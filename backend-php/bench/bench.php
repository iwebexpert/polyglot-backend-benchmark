<?php

/*
 * In-process benchmark of the domain calculations, without HTTP or framework.
 *
 * Reads a workload from stdin and prints one JSON document to stdout. The same protocol is
 * implemented for all backends; see benchmarks/README.md.
 *
 *   config <warmupSeconds> <samples> <minSampleMs> <threads>
 *   annuity <principal> <annualRatePercent> <months>
 *   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
 *
 * offers_parallel: PHP runs one thread per process from the CLI, so the parallel workload uses
 * worker processes forked with pcntl_fork (each with its own copy of the inputs), started once
 * and driven over Unix socket pairs for every sample.
 */

declare(strict_types=1);

use App\Domain\Annuity;
use App\Domain\Application;
use App\Domain\Decimals;
use App\Domain\Mortgage;
use App\Domain\Program;
use App\Domain\PropertyType;
use BcMath\Number;

require dirname(__DIR__).'/vendor/autoload.php';

/** Keeps results observable. */
$sink = null;

main();

function main(): void
{
    [$config, $annuities, $apps] = parse((string) stream_get_contents(\STDIN));
    $programs = Mortgage::defaultPrograms();
    $single = [$annuities[0]];

    $offersRep = static function () use ($apps, $programs): Number {
        $last = new Number(0);
        foreach ($apps as $app) {
            $offers = Mortgage::calculate($app, $programs);
            $last = $offers[count($offers) - 1]->loanAmount;
        }

        return $last;
    };

    $offersChecksum = offersChecksum($apps, $programs);
    $workloads = [
        measure($config, 'annuity_single', 1, annuityRep($single), annuityChecksum($single)),
        measure($config, 'annuity_batch', count($annuities), annuityRep($annuities), annuityChecksum($annuities)),
        measure($config, 'offers_batch', count($apps), $offersRep, $offersChecksum),
        measureParallel($config, 'offers_parallel', count($apps), $offersRep, $offersChecksum),
    ];

    $opcache = function_exists('opcache_get_status') ? opcache_get_status(false) : false;
    $jit = is_array($opcache) && is_array($opcache['jit'] ?? null) && true === ($opcache['jit']['on'] ?? false);
    echo json_encode([
        'runtime' => sprintf('PHP %s %s/%s (%s, OPcache %s, JIT %s)', \PHP_VERSION, strtolower(\PHP_OS_FAMILY), php_uname('m'),
            \PHP_ZTS ? 'ZTS' : 'NTS', is_array($opcache) ? 'on' : 'off', $jit ? 'on' : 'off'),
        'library' => 'BcMath\Number (ext-bcmath '.\PHP_VERSION.', arbitrary precision)',
        'cpus' => cpus(),
        'gc' => 'reference counting + cycle collector (Zend engine)',
        'workloads' => $workloads,
    ], \JSON_THROW_ON_ERROR | \JSON_UNESCAPED_SLASHES), "\n";
}

/**
 * @param list<array{Number, Number, int}> $inputs
 *
 * @return Closure(): Number
 */
function annuityRep(array $inputs): Closure
{
    return static function () use ($inputs): Number {
        $last = new Number(0);
        foreach ($inputs as [$principal, $rate, $months]) {
            $last = Annuity::payment($principal, $rate, $months)->monthly;
        }

        return $last;
    };
}

/**
 * Warms up, calibrates the repetitions per sample and records ns/op per sample. PHP has no
 * per-thread allocation counter (memory_get_usage() is the current heap size), so
 * allocBytesPerOp is null, as for Node.js.
 *
 * @param array{warmupNs: int, samples: int, minSampleNs: int, threads: int} $config
 * @param Closure(): Number                                                  $rep
 *
 * @return array<string, mixed>
 */
function measure(array $config, string $name, int $opsPerRep, Closure $rep, string $checksum): array
{
    global $sink;
    $start = hrtime(true);
    while (hrtime(true) - $start < $config['warmupNs']) {
        $sink = $rep();
    }
    $time = static function (int $n) use ($rep): int {
        global $sink;
        $start = hrtime(true);
        for ($i = 0; $i < $n; ++$i) {
            $sink = $rep();
        }

        return hrtime(true) - $start;
    };
    $reps = calibrate($config, $time);
    $nsPerOp = [];
    for ($s = 0; $s < $config['samples']; ++$s) {
        $nsPerOp[] = $time($reps) / ($reps * $opsPerRep);
    }

    return ['name' => $name, 'threads' => 1, 'opsPerRep' => $opsPerRep, 'reps' => $reps, 'nsPerOp' => $nsPerOp, 'allocBytesPerOp' => null, 'checksum' => $checksum];
}

/**
 * Every worker process runs the same repetitions at once; ns/op is wall-clock time over the
 * operations of all workers (inverse throughput).
 *
 * @param array{warmupNs: int, samples: int, minSampleNs: int, threads: int} $config
 * @param Closure(): Number                                                  $rep
 *
 * @return array<string, mixed>
 */
function measureParallel(array $config, string $name, int $opsPerRep, Closure $rep, string $checksum): array
{
    $workers = [];
    for ($w = 0; $w < $config['threads']; ++$w) {
        [$parent, $child] = stream_socket_pair(\STREAM_PF_UNIX, \STREAM_SOCK_STREAM, \STREAM_IPPROTO_IP) ?: throw new RuntimeException('socket pair');
        $pid = pcntl_fork();
        if (-1 === $pid) {
            throw new RuntimeException('fork failed');
        }
        if (0 === $pid) {
            fclose($parent);
            worker($child, $rep);
        }
        fclose($child);
        $workers[$pid] = $parent;
    }
    $run = static function (int $reps) use ($workers): int {
        $start = hrtime(true);
        foreach ($workers as $socket) {
            fwrite($socket, "$reps\n");
        }
        foreach ($workers as $socket) {
            fgets($socket);
        }

        return hrtime(true) - $start;
    };

    $start = hrtime(true);
    while (hrtime(true) - $start < $config['warmupNs']) {
        $run(1);
    }
    $reps = calibrate($config, $run);
    $nsPerOp = [];
    for ($s = 0; $s < $config['samples']; ++$s) {
        $nsPerOp[] = $run($reps) / ($reps * $opsPerRep * $config['threads']);
    }
    foreach ($workers as $pid => $socket) {
        fwrite($socket, "0\n");
        fclose($socket);
        pcntl_waitpid($pid, $status);
    }

    return ['name' => $name, 'threads' => $config['threads'], 'opsPerRep' => $opsPerRep, 'reps' => $reps, 'nsPerOp' => $nsPerOp, 'allocBytesPerOp' => null, 'checksum' => $checksum];
}

/**
 * A worker process: runs the requested repetitions, answers when done; 0 ends it.
 *
 * @param resource          $socket
 * @param Closure(): Number $rep
 */
function worker($socket, Closure $rep): never
{
    global $sink;
    while (false !== ($line = fgets($socket)) && ($reps = (int) $line) > 0) {
        for ($i = 0; $i < $reps; ++$i) {
            $sink = $rep();
        }
        fwrite($socket, "done\n");
    }
    exit(0);
}

/**
 * @param array{warmupNs: int, samples: int, minSampleNs: int, threads: int} $config
 * @param Closure(int): int                                                  $time
 */
function calibrate(array $config, Closure $time): int
{
    $reps = 1;
    while ($time($reps) < $config['minSampleNs']) {
        $reps *= 2;
    }

    return $reps;
}

/** @param list<array{Number, Number, int}> $inputs */
function annuityChecksum(array $inputs): string
{
    $monthly = $over = new Number(0);
    foreach ($inputs as [$principal, $rate, $months]) {
        $p = Annuity::payment($principal, $rate, $months);
        $monthly = $monthly->add($p->monthly);
        $over = $over->add($p->overpayment);
    }

    return Decimals::fixed($monthly, 2).'|'.Decimals::fixed($over, 2);
}

/**
 * @param list<Application> $apps
 * @param list<Program>     $programs
 */
function offersChecksum(array $apps, array $programs): string
{
    $monthly = new Number(0);
    $available = $reasons = 0;
    foreach ($apps as $app) {
        foreach (Mortgage::calculate($app, $programs) as $offer) {
            if (null !== $offer->payment) {
                $monthly = $monthly->add($offer->payment->monthly);
                ++$available;
            }
            $reasons += count($offer->reasons);
        }
    }

    return Decimals::fixed($monthly, 2)."|$available|$reasons";
}

/** The CPUs this process may run on (nproc honours the container's cpuset). */
function cpus(): int
{
    $n = (int) shell_exec('nproc 2>/dev/null');

    return $n > 0 ? $n : 1;
}

/**
 * @return array{array{warmupNs: int, samples: int, minSampleNs: int, threads: int}, non-empty-list<array{Number, Number, int}>, non-empty-list<Application>}
 */
function parse(string $text): array
{
    $config = null;
    $annuities = $apps = [];
    foreach (explode("\n", $text) as $line) {
        $f = preg_split('/\s+/', trim($line)) ?: [];
        match ([$f[0], count($f)]) {
            ['config', 5] => $config = [
                'warmupNs' => (int) round((float) $f[1] * 1e9),
                'samples' => (int) $f[2],
                'minSampleNs' => (int) round((float) $f[3] * 1e6),
                'threads' => (int) $f[4],
            ],
            ['annuity', 4] => $annuities[] = [number($f[1]), number($f[2]), (int) $f[3]],
            ['application', 6] => $apps[] = new Application(
                number($f[1]),
                number($f[2]),
                (int) $f[3],
                PropertyType::from($f[4]),
                '1' === $f[5],
            ),
            default => null,
        };
    }
    if (null === $config || [] === $annuities || [] === $apps) {
        throw new RuntimeException('incomplete input: need config, annuity and application lines');
    }

    return [$config, $annuities, $apps];
}

function number(string $text): Number
{
    return is_numeric($text) ? new Number($text) : throw new RuntimeException("not a decimal: $text");
}
