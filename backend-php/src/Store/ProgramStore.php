<?php

declare(strict_types=1);

namespace App\Store;

use App\Domain\InvalidInput;
use App\Domain\Mortgage;
use App\Domain\Program;
use App\Domain\PropertyType;
use App\Domain\TermsUpdate;
use BcMath\Number;

/**
 * The program list, shared by every PHP thread of the server process.
 *
 * PHP threads (FrankenPHP workers) share no memory, so the list lives in APCu, the shared
 * memory of the process: one entry holding the whole list. A reader gets a complete snapshot
 * (an APCu entry is replaced atomically); an update takes an exclusive file lock, reads the
 * list, applies the change and stores the new list (copy on write), so concurrent updates are
 * serialized and none is lost.
 *
 * @phpstan-type Row array{id: string, name: string, annualRate: numeric-string, minDownPaymentPercent: numeric-string, propertyTypes: list<string>, familyProgramOnly: bool}
 */
final class ProgramStore
{
    private const string KEY = 'mortgage-lab.programs';

    public function __construct(private readonly string $lockFile)
    {
    }

    /** @return list<Program> */
    public function list(): array
    {
        return array_map(self::fromRow(...), $this->rows());
    }

    /**
     * Applies new terms to one program.
     *
     * @return Program|null the updated program, or null when no program has this id
     *
     * @throws InvalidInput every rule the new terms violate; nothing is changed
     */
    public function updateTerms(string $id, TermsUpdate $update): ?Program
    {
        $lock = fopen($this->lockFile, 'c') ?: throw new \RuntimeException("cannot open {$this->lockFile}");
        try {
            flock($lock, \LOCK_EX);
            $programs = $this->list();
            foreach ($programs as $index => $program) {
                if ($program->id === $id) {
                    $programs[$index] = $updated = $program->withTerms($update);
                    apcu_store(self::KEY, array_map(self::toRow(...), $programs));

                    return $updated;
                }
            }

            return null;
        } finally {
            flock($lock, \LOCK_UN);
            fclose($lock);
        }
    }

    /** @return list<Row> */
    private function rows(): array
    {
        /** @var list<Row>|false $rows */
        $rows = apcu_fetch(self::KEY);
        if (false !== $rows) {
            return $rows;
        }

        // Created atomically: concurrent first readers see the same list.
        /** @var list<Row> $rows */
        $rows = apcu_entry(self::KEY, static fn (): array => array_map(self::toRow(...), Mortgage::defaultPrograms()));

        return $rows;
    }

    /** @return Row */
    private static function toRow(Program $p): array
    {
        return [
            'id' => $p->id,
            'name' => $p->name,
            'annualRate' => (string) $p->annualRate,
            'minDownPaymentPercent' => (string) $p->minDownPaymentPercent,
            'propertyTypes' => array_map(static fn (PropertyType $t): string => $t->value, $p->propertyTypes),
            'familyProgramOnly' => $p->familyProgramOnly,
        ];
    }

    /** @param Row $row */
    private static function fromRow(array $row): Program
    {
        return new Program(
            $row['id'],
            $row['name'],
            new Number($row['annualRate']),
            new Number($row['minDownPaymentPercent']),
            array_map(PropertyType::from(...), $row['propertyTypes']),
            $row['familyProgramOnly'],
        );
    }
}
