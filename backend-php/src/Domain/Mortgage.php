<?php

declare(strict_types=1);

namespace App\Domain;

use BcMath\Number;

final class Mortgage
{
    /**
     * The fictional programs the service starts with.
     *
     * @return list<Program>
     */
    public static function defaultPrograms(): array
    {
        return [
            new Program('bank-a', 'Bank A', new Number(6), new Number(20), [PropertyType::NewBuilding], true),
            new Program('bank-b', 'Bank B', new Number(12), new Number(30), [], false),
            new Program('bank-c', 'Bank C', new Number(14), new Number(15), [], false),
        ];
    }

    /**
     * An offer for every program, in program order.
     *
     * @param list<Program> $programs
     *
     * @return list<Offer>
     *
     * @throws InvalidInput every rule the application violates
     */
    public static function calculate(Application $application, array $programs): array
    {
        Rules::validate($application, Rules::APPLICATION_CHECKS);
        $loanAmount = $application->price->sub($application->downPayment);
        $months = $application->termYears * 12;

        $offers = [];
        foreach ($programs as $program) {
            $reasons = Rules::checkEligibility($program, $application);
            $offers[] = [] === $reasons
                ? Offer::available($program, $loanAmount, Annuity::payment($loanAmount, $program->annualRate, $months))
                : Offer::unavailable($program, $loanAmount, $reasons);
        }

        return $offers;
    }
}
