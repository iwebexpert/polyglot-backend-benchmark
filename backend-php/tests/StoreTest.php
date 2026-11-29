<?php

declare(strict_types=1);

namespace App\Tests;

use App\Domain\InvalidInput;
use App\Domain\Program;
use App\Domain\TermsUpdate;
use App\Store\ProgramStore;
use BcMath\Number;
use PHPUnit\Framework\TestCase;

final class StoreTest extends TestCase
{
    private ProgramStore $store;

    protected function setUp(): void
    {
        apcu_clear_cache();
        $this->store = new ProgramStore(sys_get_temp_dir().'/mortgage-lab-store-test.lock');
    }

    /** @param int|numeric-string $value */
    private static function rate(int|string $value): TermsUpdate
    {
        return new TermsUpdate(annualRate: new Number($value));
    }

    public function testUpdatesTerms(): void
    {
        self::assertInstanceOf(Program::class, $this->store->updateTerms('bank-b', self::rate('7.25')));
        self::assertSame('7.25', (string) $this->store->list()[1]->annualRate);
        self::assertNull($this->store->updateTerms('missing', self::rate(5)));
        try {
            $this->store->updateTerms('bank-b', self::rate(0));
            self::fail('expected InvalidInput');
        } catch (InvalidInput) {
        }
        self::assertSame('7.25', (string) $this->store->list()[1]->annualRate, 'a rejected update changes nothing');
    }

    /**
     * PHP threads and processes share no memory; APCu's shared memory survives fork(), so forked
     * processes exercise the store as FrankenPHP's threads do. Every update sets both terms of
     * bank-c to the same value: a reader that ever sees them differ has read a torn update.
     * A child reports through its exit code and ends with exec, so PHPUnit's shutdown handlers
     * never run in it.
     */
    public function testHandlesConcurrentReadsAndUpdates(): void
    {
        $children = [];
        for ($i = 0; $i < 8; ++$i) {
            $pid = pcntl_fork();
            self::assertNotSame(-1, $pid);
            if (0 === $pid) {
                $consistent = true;
                for ($k = 0; $k < 100; ++$k) {
                    $value = new Number(($i * 100 + $k) % 20 + 1);
                    $this->store->updateTerms('bank-c', new TermsUpdate($value, $value));
                    $bankC = $this->store->list()[2];
                    $consistent = $consistent && 0 === $bankC->annualRate->compare($bankC->minDownPaymentPercent);
                }
                pcntl_exec($consistent ? '/bin/true' : '/bin/false');
            }
            $children[] = $pid;
        }
        foreach ($children as $pid) {
            $status = 0;
            pcntl_waitpid($pid, $status);
            self::assertSame(0, \is_int($status) ? pcntl_wexitstatus($status) : -1, 'a reader saw a torn update');
        }
        $bankC = $this->store->list()[2];
        self::assertSame(0, $bankC->annualRate->compare($bankC->minDownPaymentPercent));
        self::assertTrue($bankC->annualRate->compare(1) >= 0 && $bankC->annualRate->compare(20) <= 0);
    }
}
