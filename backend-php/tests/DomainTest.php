<?php

declare(strict_types=1);

namespace App\Tests;

use App\Domain\Annuity;
use App\Domain\Application;
use App\Domain\Decimals;
use App\Domain\InvalidInput;
use App\Domain\MonthsOutOfRange;
use App\Domain\Mortgage;
use App\Domain\Offer;
use App\Domain\Program;
use App\Domain\PropertyType;
use App\Domain\Reason;
use App\Domain\ReasonCode;
use App\Domain\Rules;
use App\Domain\TermsUpdate;
use BcMath\Number;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Domain tests. Expected payments come from an independent implementation (Python `decimal`,
 * 60 significant digits, ROUND_HALF_UP), not from this code.
 */
final class DomainTest extends TestCase
{
    /**
     * The valid application of the tests, with some fields replaced.
     *
     * @param numeric-string $price
     * @param numeric-string $downPayment
     */
    private static function application(
        string $price = '10000000',
        string $downPayment = '2000000',
        int $termYears = 20,
        PropertyType $propertyType = PropertyType::NewBuilding,
        bool $familyProgram = true,
    ): Application {
        return new Application(new Number($price), new Number($downPayment), $termYears, $propertyType, $familyProgram);
    }

    /**
     * @param numeric-string     $minDownPaymentPercent
     * @param list<PropertyType> $propertyTypes
     */
    private static function program(
        string $minDownPaymentPercent = '20',
        array $propertyTypes = [PropertyType::NewBuilding],
        bool $familyProgramOnly = true,
    ): Program {
        return new Program('p', 'P', new Number('6'), new Number($minDownPaymentPercent), $propertyTypes, $familyProgramOnly);
    }

    /** @return iterable<string, array{numeric-string, numeric-string, int, string, string, string}> */
    public static function referencePayments(): iterable
    {
        yield 'textbook 100k at 6% for 30y' => ['100000', '6', 360, '599.55', '215838.00', '115838.00'];
        yield 'eight million at 6% for 20y' => ['8000000', '6', 240, '57314.48', '13755475.20', '5755475.20'];
        yield 'non-terminating 14%' => ['8000000', '14', 240, '99481.66', '23875598.40', '15875598.40'];
        yield 'seven million at 12% for 30y' => ['7000000', '12', 360, '72002.88', '25921036.80', '18921036.80'];
        yield 'rounds up from xx5066' => ['4250000', '14', 60, '98890.07', '5933404.20', '1683404.20'];
        yield 'tiny rate' => ['1000000', '0.01', 12, '83337.85', '1000054.20', '54.20'];
        yield 'zero rate' => ['1200000', '0', 120, '10000.00', '1200000.00', '0.00'];
        // 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding: 1.66).
        yield 'exact tie rounds away from zero' => ['99.90', '0', 60, '1.67', '100.20', '0.30'];
    }

    /**
     * @param numeric-string $principal
     * @param numeric-string $rate
     */
    #[DataProvider('referencePayments')]
    public function testCalculatesReferencePayments(string $principal, string $rate, int $months, string $monthly, string $total, string $overpayment): void
    {
        $p = Annuity::payment(new Number($principal), new Number($rate), $months);
        self::assertSame(
            [$monthly, $total, $overpayment],
            [Decimals::fixed($p->monthly, 2), Decimals::fixed($p->total, 2), Decimals::fixed($p->overpayment, 2)],
        );
    }

    /** @return iterable<array{int}> */
    public static function invalidMonths(): iterable
    {
        yield [0];
        yield [-1];
        yield [Application::MAX_TERM_YEARS * 12 + 1];
    }

    #[DataProvider('invalidMonths')]
    public function testRejectsInvalidMonths(int $months): void
    {
        try {
            Annuity::payment(new Number('100000'), new Number('6'), $months);
            self::fail('expected MonthsOutOfRange');
        } catch (MonthsOutOfRange $e) {
            self::assertSame($months, $e->months);
        }
    }

    /** @return iterable<string, array{Application, list<string>}> */
    public static function applications(): iterable
    {
        yield 'valid' => [self::application(), []];
        yield 'zero down payment' => [self::application(downPayment: '0'), []];
        yield 'down payment one cent below price' => [self::application(downPayment: '9999999.99'), []];
        yield 'term at lower bound' => [self::application(termYears: Application::MIN_TERM_YEARS), []];
        yield 'term at upper bound' => [self::application(termYears: Application::MAX_TERM_YEARS), []];
        yield 'term below lower bound' => [self::application(termYears: Application::MIN_TERM_YEARS - 1), ['termYears']];
        yield 'term above upper bound' => [self::application(termYears: Application::MAX_TERM_YEARS + 1), ['termYears']];
        yield 'negative down payment' => [self::application(downPayment: '-0.01'), ['downPayment']];
        yield 'down payment equal to price' => [self::application(downPayment: '10000000'), ['downPayment']];
        // Price 0 also makes the down payment not less than the price: both are reported.
        yield 'zero price' => [self::application(price: '0'), ['price', 'downPayment']];
        yield 'every violation is reported' => [
            self::application(price: '-1', downPayment: '-2', termYears: 0),
            ['price', 'downPayment', 'termYears'],
        ];
    }

    /** @param list<string> $expected */
    #[DataProvider('applications')]
    public function testValidatesApplications(Application $application, array $expected): void
    {
        try {
            Mortgage::calculate($application, []);
            $fields = [];
        } catch (InvalidInput $e) {
            $fields = array_map(static fn ($error) => $error->field, $e->errors);
        }
        self::assertSame($expected, $fields);
    }

    /** @return iterable<string, array{\Closure(Program, Application): ?Reason, Program, Application, ?ReasonCode}> */
    public static function conditions(): iterable
    {
        $minDownPayment = Rules::minDownPayment(...);
        $propertyType = Rules::allowedPropertyType(...);
        $family = Rules::familyProgramOnly(...);
        yield 'down payment exactly at minimum' => [$minDownPayment, self::program(), self::application(), null];
        yield 'down payment one cent below minimum' => [$minDownPayment, self::program(), self::application(downPayment: '1999999.99'), ReasonCode::DownPaymentTooLow];
        yield 'fractional minimum just enough' => [
            $minDownPayment,
            self::program(minDownPaymentPercent: '15.5'),
            self::application(price: '1234567.89', downPayment: '191358.03'),
            null,
        ];
        yield 'fractional minimum one cent short' => [
            $minDownPayment,
            self::program(minDownPaymentPercent: '15.5'),
            self::application(price: '1234567.89', downPayment: '191358.02'),
            ReasonCode::DownPaymentTooLow,
        ];
        yield 'allowed property type' => [$propertyType, self::program(), self::application(), null];
        yield 'disallowed property type' => [$propertyType, self::program(), self::application(propertyType: PropertyType::Secondary), ReasonCode::PropertyTypeNotAllowed];
        yield 'empty list allows any type' => [$propertyType, self::program(propertyTypes: []), self::application(propertyType: PropertyType::Secondary), null];
        yield 'family program met' => [$family, self::program(), self::application(), null];
        yield 'family program not met' => [$family, self::program(), self::application(familyProgram: false), ReasonCode::FamilyProgramRequired];
        yield 'family program not required' => [$family, self::program(familyProgramOnly: false), self::application(familyProgram: false), null];
    }

    /** @param \Closure(Program, Application): ?Reason $rule */
    #[DataProvider('conditions')]
    public function testChecksOneCondition(\Closure $rule, Program $program, Application $application, ?ReasonCode $expected): void
    {
        self::assertSame($expected, $rule($program, $application)?->code);
    }

    public function testReportsEveryReason(): void
    {
        $application = self::application(
            downPayment: '1000000',
            propertyType: PropertyType::Secondary,
            familyProgram: false,
        );
        self::assertSame(
            [ReasonCode::DownPaymentTooLow, ReasonCode::PropertyTypeNotAllowed, ReasonCode::FamilyProgramRequired],
            array_map(static fn (Reason $r) => $r->code, Rules::checkEligibility(Mortgage::defaultPrograms()[0], $application)),
        );
    }

    public function testExplainsTheRequiredDownPayment(): void
    {
        $reason = Rules::minDownPayment(
            self::program(minDownPaymentPercent: '30'),
            self::application(downPayment: '1000000'),
        );
        self::assertSame('down payment must be at least 30% of the price (3000000.00)', $reason?->message);
    }

    public function testBuildsAnOfferPerProgram(): void
    {
        $summary = array_map(
            static fn (Offer $offer) => null !== $offer->payment
                ? "{$offer->program->id} {$offer->loanAmount} {$offer->payment->monthly}"
                : "{$offer->program->id} {$offer->loanAmount} ".implode(',', array_map(static fn (Reason $r) => $r->code->value, $offer->reasons)),
            Mortgage::calculate(self::application(), Mortgage::defaultPrograms()),
        );
        // 10M price, 2M (20%) down: bank-b needs 30%.
        self::assertSame(['bank-a 8000000 57314.48', 'bank-b 8000000 down_payment_too_low', 'bank-c 8000000 99481.66'], $summary);
    }

    public function testAppliesValidTermsWithoutTouchingTheOriginal(): void
    {
        $original = Mortgage::defaultPrograms()[0];
        $updated = $original->withTerms(new TermsUpdate(annualRate: new Number('5.5')));
        self::assertSame(
            ['5.5', '20', '6'],
            [Decimals::plain($updated->annualRate), Decimals::plain($updated->minDownPaymentPercent), Decimals::plain($original->annualRate)],
        );
    }

    public function testRejectsInvalidTerms(): void
    {
        try {
            Mortgage::defaultPrograms()[0]->withTerms(new TermsUpdate(new Number('0'), new Number('100')));
            self::fail('expected InvalidInput');
        } catch (InvalidInput $e) {
            self::assertSame(['annualRate', 'minDownPaymentPercent'], array_map(static fn ($error) => $error->field, $e->errors));
        }
    }
}
