<?php

declare(strict_types=1);

namespace App\Api\Http;

use App\Api\Contract\CalculateRequest;
use App\Api\Contract\CalculateResponse;
use App\Api\Contract\ErrorModel;
use App\Api\Contract\ProgramDto;
use App\Api\Contract\ProgramId;
use App\Api\Contract\ProgramList;
use App\Api\Contract\UpdateProgramRequest;
use App\Api\Problem;
use App\Domain\Mortgage;
use App\Store\ProgramStore;
use Nelmio\ApiDocBundle\Attribute\Model;
use OpenApi\Attributes as OA;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\Routing\Attribute\Route;

/** The three endpoints. Business-rule violations (InvalidInput) become 422 in ProblemListener. */
final class MortgageController extends AbstractController
{
    public function __construct(private readonly ProgramStore $store)
    {
    }

    #[Route('/api/programs', name: 'list_programs', methods: ['GET'])]
    #[OA\Get(
        operationId: 'list-programs',
        description: 'Returns all bank programs with their current terms and eligibility conditions.',
        summary: 'List bank programs',
        tags: ['Programs'],
        responses: [new OA\Response(response: 200, description: 'OK', content: new Model(type: ProgramList::class))],
    )]
    public function listPrograms(): JsonResponse
    {
        return $this->json(ProgramList::from($this->store->list()));
    }

    #[Route('/api/calculate', name: 'calculate_offers', methods: ['POST'])]
    #[OA\Post(
        operationId: 'calculate-offers',
        description: <<<'MD'
            Calculates an offer for every program.

            Invalid input is rejected with **422** in one error format, in two stages:
            1. **Structure** (the request shape, Symfony Validator): required fields, JSON types, string patterns, `termYears` range, `propertyType` values, unknown fields.
            2. **Business rules** (domain code): `price > 0`, `downPayment < price`.

            An unavailable program is **not** an error: its offer has `available: false`, no `payment` and a list of `reasons`.
            MD,
        summary: 'Calculate mortgage offers',
        requestBody: new OA\RequestBody(required: true, content: new Model(type: CalculateRequest::class)),
        tags: ['Calculator'],
        responses: [
            new OA\Response(response: 200, description: 'OK', content: new Model(type: CalculateResponse::class)),
            new OA\Response(response: 422, description: 'Invalid input', content: new OA\MediaType(
                mediaType: 'application/problem+json',
                schema: new OA\Schema(ref: new Model(type: ErrorModel::class)),
            )),
        ],
    )]
    public function calculateOffers(CalculateRequest $body): JsonResponse
    {
        return $this->json(CalculateResponse::from(Mortgage::calculate($body->toDomain(), $this->store->list())));
    }

    #[Route('/api/programs/{id}', name: 'update_program', methods: ['PATCH'])]
    #[OA\Patch(
        operationId: 'update-program',
        description: 'Changes the interest rate and/or the minimum down payment. Fields that are not sent stay unchanged. New terms apply to subsequent calculations.',
        summary: 'Update program terms',
        requestBody: new OA\RequestBody(required: true, content: new Model(type: UpdateProgramRequest::class)),
        tags: ['Programs'],
        parameters: [new OA\PathParameter(
            name: 'id',
            description: 'Program ID.',
            required: true,
            schema: new OA\Schema(description: 'Program ID.', type: 'string', maxLength: ProgramId::MAX_LENGTH, examples: ['bank-a']),
        )],
        responses: [
            new OA\Response(response: 200, description: 'OK', content: new Model(type: ProgramDto::class)),
            new OA\Response(response: 404, description: 'Program not found', content: new OA\MediaType(
                mediaType: 'application/problem+json',
                schema: new OA\Schema(ref: new Model(type: ErrorModel::class)),
            )),
            new OA\Response(response: 422, description: 'Invalid input', content: new OA\MediaType(
                mediaType: 'application/problem+json',
                schema: new OA\Schema(ref: new Model(type: ErrorModel::class)),
            )),
        ],
    )]
    public function updateProgram(ProgramId $programId, UpdateProgramRequest $body): JsonResponse
    {
        $program = $this->store->updateTerms($programId->value, $body->toDomain()) ?? throw Problem::notFound('program not found');

        return $this->json(ProgramDto::from($program));
    }
}
