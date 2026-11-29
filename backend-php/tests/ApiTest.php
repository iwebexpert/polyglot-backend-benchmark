<?php

declare(strict_types=1);

namespace App\Tests;

use App\Api\Docs\OpenApiDocument;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;

/**
 * API tests: the kernel handles requests in-process through Symfony's KernelBrowser (no network),
 * as MockMvc or WebApplicationFactory do in the other backends. The client reboots the kernel
 * between requests; the program store lives in APCu, so updates survive that, as they survive
 * a change of FrankenPHP worker.
 */
final class ApiTest extends WebTestCase
{
    private const string VALID = '{"price":"10000000","downPayment":"2000000","termYears":20,"propertyType":"new_building","familyProgram":true}';

    private KernelBrowser $client;

    protected function setUp(): void
    {
        apcu_clear_cache();
        $this->client = self::createClient();
    }

    /** @return array{int, string, mixed} status, content type, decoded JSON body */
    private function send(string $method, string $path, ?string $body = null): array
    {
        $this->client->request($method, $path, server: ['CONTENT_TYPE' => 'application/json'], content: $body);
        $response = $this->client->getResponse();
        $content = (string) $response->getContent();

        return [$response->getStatusCode(), (string) $response->headers->get('Content-Type'), json_decode($content, true)];
    }

    /**
     * The valid request with some fields replaced; a null value removes the field.
     *
     * @param array<string, mixed> $changes
     */
    private static function with(array $changes): string
    {
        /** @var array<string, mixed> $request */
        $request = json_decode(self::VALID, true);
        foreach ($changes as $key => $value) {
            if (null === $value) {
                unset($request[$key]);
            } else {
                $request[$key] = $value;
            }
        }

        return json_encode($request, \JSON_THROW_ON_ERROR);
    }

    /**
     * Asserts a 422 problem response and returns its sorted error locations.
     *
     * @param array{int, string, mixed} $answer
     *
     * @return list<string>
     */
    private static function errorLocations(array $answer): array
    {
        [$status, $contentType, $body] = $answer;
        self::assertSame(422, $status, (string) json_encode($body));
        self::assertSame('application/problem+json', $contentType);
        self::assertIsArray($body);
        self::assertIsArray($body['errors']);
        $locations = array_map(static fn (mixed $e): string => \is_array($e) && \is_string($e['location']) ? $e['location'] : '', $body['errors']);
        sort($locations);

        return $locations;
    }

    public function testListsPrograms(): void
    {
        self::assertSame([200, 'application/json', ['programs' => [
            ['id' => 'bank-a', 'name' => 'Bank A', 'annualRate' => '6.00', 'minDownPaymentPercent' => '20.00', 'propertyTypes' => ['new_building'], 'familyProgramOnly' => true],
            ['id' => 'bank-b', 'name' => 'Bank B', 'annualRate' => '12.00', 'minDownPaymentPercent' => '30.00', 'propertyTypes' => [], 'familyProgramOnly' => false],
            ['id' => 'bank-c', 'name' => 'Bank C', 'annualRate' => '14.00', 'minDownPaymentPercent' => '15.00', 'propertyTypes' => [], 'familyProgramOnly' => false],
        ]]], $this->send('GET', '/api/programs'));
    }

    public function testCalculatesOffers(): void
    {
        self::assertEquals([200, 'application/json', ['offers' => [
            ['programId' => 'bank-a', 'programName' => 'Bank A', 'available' => true, 'annualRate' => '6.00', 'loanAmount' => '8000000.00', 'reasons' => [],
                'payment' => ['monthly' => '57314.48', 'total' => '13755475.20', 'overpayment' => '5755475.20']],
            ['programId' => 'bank-b', 'programName' => 'Bank B', 'available' => false, 'annualRate' => '12.00', 'loanAmount' => '8000000.00',
                'reasons' => [['code' => 'down_payment_too_low', 'message' => 'down payment must be at least 30% of the price (3000000.00)']]],
            ['programId' => 'bank-c', 'programName' => 'Bank C', 'available' => true, 'annualRate' => '14.00', 'loanAmount' => '8000000.00', 'reasons' => [],
                'payment' => ['monthly' => '99481.66', 'total' => '23875598.40', 'overpayment' => '15875598.40']],
        ]]], $this->send('POST', '/api/calculate', self::VALID));
    }

    /** @return iterable<string, array{array<string, mixed>, list<string>}> */
    public static function invalidCalculations(): iterable
    {
        // Stage 1: structure, checked against the request shape before binding.
        yield 'term below minimum' => [['termYears' => 4], ['body.termYears']];
        yield 'term above maximum' => [['termYears' => 31], ['body.termYears']];
        yield 'unknown property type' => [['propertyType' => 'villa'], ['body.propertyType']];
        yield 'amount as JSON number' => [['price' => 10_000_000], ['body.price']];
        yield 'number as JSON string' => [['termYears' => '20'], ['body.termYears']];
        yield 'negative amount' => [['downPayment' => '-1'], ['body.downPayment']];
        yield 'three fractional digits' => [['price' => '100.001'], ['body.price']];
        yield 'non-ASCII digits' => [['price' => '١٠٠'], ['body.price']];
        yield 'missing field' => [['familyProgram' => null], ['body.familyProgram']];
        yield 'unknown field' => [['income' => '1'], ['body.income']];
        yield 'several structural errors' => [['termYears' => 3, 'propertyType' => 'villa'], ['body.propertyType', 'body.termYears']];
        yield 'every structural error at once' => [['price' => 1, 'termYears' => 'x', 'income' => '1'], ['body.income', 'body.price', 'body.termYears']];
        // Business rules run only on structurally valid input.
        yield 'structure is checked first' => [['termYears' => 3, 'downPayment' => '20000000'], ['body.termYears']];
        // Stage 2: business rules, checked by the domain code.
        yield 'zero price' => [['price' => '0', 'downPayment' => '0'], ['body.downPayment', 'body.price']];
        yield 'down payment equal to price' => [['downPayment' => '10000000'], ['body.downPayment']];
    }

    /**
     * @param array<string, mixed> $changes
     * @param list<string>         $expected
     */
    #[DataProvider('invalidCalculations')]
    public function testRejectsInvalidCalculations(array $changes, array $expected): void
    {
        self::assertSame($expected, self::errorLocations($this->send('POST', '/api/calculate', self::with($changes))));
    }

    public function testRejectsNullAndNonObjectBodies(): void
    {
        self::assertSame(['body.price'], self::errorLocations($this->send('POST', '/api/calculate', self::with(['price' => []]))));
        self::assertSame(['body'], self::errorLocations($this->send('POST', '/api/calculate', '[1, 2]')));
        self::assertSame(['body'], self::errorLocations($this->send('POST', '/api/calculate', 'null')));
    }

    public function testReportsBusinessErrorsInTheProblemFormat(): void
    {
        self::assertSame([422, 'application/problem+json', [
            'status' => 422, 'title' => 'Unprocessable Entity', 'detail' => 'validation failed',
            'errors' => [['location' => 'body.downPayment', 'message' => 'must be less than the property price', 'value' => '10000000']],
        ]], $this->send('POST', '/api/calculate', self::with(['downPayment' => '10000000.00'])));
    }

    public function testUpdatesTermsUsedByTheNextCalculation(): void
    {
        self::assertSame(
            [200, 'application/json', ['id' => 'bank-b', 'name' => 'Bank B', 'annualRate' => '5.50', 'minDownPaymentPercent' => '20.00', 'propertyTypes' => [], 'familyProgramOnly' => false]],
            $this->send('PATCH', '/api/programs/bank-b', '{"annualRate":"5.5","minDownPaymentPercent":"20"}'),
        );
        [, , $body] = $this->send('POST', '/api/calculate', self::VALID);
        self::assertIsArray($body);
        self::assertIsArray($body['offers']);
        self::assertIsArray($body['offers'][1]);
        self::assertSame([true, '5.50'], [$body['offers'][1]['available'], $body['offers'][1]['annualRate']]);
    }

    public function testReturns404ForAnUnknownProgram(): void
    {
        self::assertSame(
            [404, 'application/problem+json', ['status' => 404, 'title' => 'Not Found', 'detail' => 'program not found']],
            $this->send('PATCH', '/api/programs/missing', '{"annualRate":"5"}'),
        );
    }

    /** @return iterable<string, array{string, string}> */
    public static function invalidUpdates(): iterable
    {
        yield 'empty patch' => ['{}', 'body'];
        yield 'rate out of pattern range' => ['{"annualRate":"100"}', 'body.annualRate'];
        yield 'rate as JSON number' => ['{"annualRate":5}', 'body.annualRate'];
        yield 'rate as null' => ['{"annualRate":null}', 'body.annualRate'];
        yield 'zero rate (business rule)' => ['{"annualRate":"0"}', 'body.annualRate'];
    }

    #[DataProvider('invalidUpdates')]
    public function testRejectsInvalidUpdates(string $body, string $expected): void
    {
        self::assertSame([$expected], self::errorLocations($this->send('PATCH', '/api/programs/bank-a', $body)));
    }

    public function testRejectsATooLongProgramId(): void
    {
        self::assertSame(['path.id'], self::errorLocations($this->send('PATCH', '/api/programs/'.str_repeat('x', 65), '{"annualRate":"5"}')));
    }

    public function testRejectsMalformedJson(): void
    {
        [$status, $contentType] = $this->send('POST', '/api/calculate', '{bad');
        self::assertSame([400, 'application/problem+json'], [$status, $contentType]);
    }

    public function testAnswersUnknownPathsWithAProblem(): void
    {
        self::assertSame(
            [404, 'application/problem+json', ['status' => 404, 'title' => 'Not Found', 'detail' => 'no such endpoint']],
            $this->send('GET', '/api/nothing'),
        );
    }

    /** @return iterable<string, array{string, non-empty-string}> */
    public static function docs(): iterable
    {
        yield 'scalar' => ['/docs', 'text/html'];
        yield 'openapi json' => ['/openapi.json', 'application/json'];
        yield 'openapi yaml' => ['/openapi.yaml', 'application/yaml'];
    }

    /** @param non-empty-string $contentType */
    #[DataProvider('docs')]
    public function testServesTheDocs(string $path, string $contentType): void
    {
        $this->client->request('GET', $path);
        $response = $this->client->getResponse();
        self::assertSame(200, $response->getStatusCode());
        self::assertStringStartsWith($contentType, (string) $response->headers->get('Content-Type'));
    }

    /** The committed contract must match the code; regenerate it with `make php-openapi`. */
    public function testOpenapiFileIsUpToDate(): void
    {
        $committed = json_decode((string) file_get_contents(\dirname(__DIR__).'/openapi.json'), true);
        $document = self::getContainer()->get(OpenApiDocument::class);
        self::assertInstanceOf(OpenApiDocument::class, $document);
        self::assertSame('3.1.0', $document->toArray()['openapi']);
        self::assertEquals($committed, $document->toArray(), 'openapi.json is out of date: run `make php-openapi`');
        [, , $served] = $this->send('GET', '/openapi.json');
        self::assertEquals($committed, $served);
    }
}
