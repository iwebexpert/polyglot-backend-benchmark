<?php

declare(strict_types=1);

namespace App\Api\Http;

use App\Api\Contract\ErrorDetail;
use App\Api\Contract\ProgramId;
use App\Api\Contract\RequestBody;
use App\Api\Problem;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Controller\ValueResolverInterface;
use Symfony\Component\HttpKernel\ControllerMetadata\ArgumentMetadata;
use Symfony\Component\Serializer\Normalizer\DenormalizerInterface;
use Symfony\Component\Validator\Constraint;
use Symfony\Component\Validator\ConstraintViolationInterface;
use Symfony\Component\Validator\Validator\ValidatorInterface;

/**
 * Binds the typed controller arguments of the contract, in parameter order:
 *  - ProgramId from the {id} path parameter, checked for its length (the argument must not be
 *    named $id, or Symfony would pass the raw route attribute);
 *  - a RequestBody DTO from the JSON body: malformed JSON is a 400; the decoded object is
 *    checked against the DTO's shape (every structural error at once, 422); only then does the
 *    Serializer bind it, which cannot fail any more.
 */
final class RequestResolver implements ValueResolverInterface
{
    /** @var array<class-string<RequestBody>, Constraint> */
    private array $shapes = [];

    public function __construct(
        private readonly ValidatorInterface $validator,
        private readonly DenormalizerInterface $denormalizer,
    ) {
    }

    /** @return iterable<ProgramId|RequestBody> */
    public function resolve(Request $request, ArgumentMetadata $argument): iterable
    {
        $type = $argument->getType();
        if (ProgramId::class === $type) {
            return [$this->programId($request)];
        }
        if (null !== $type && is_subclass_of($type, RequestBody::class)) {
            return [$this->body($request, $type)];
        }

        return [];
    }

    private function programId(Request $request): ProgramId
    {
        $id = $request->attributes->getString('id');
        if (mb_strlen($id) > ProgramId::MAX_LENGTH) {
            throw Problem::validation([new ErrorDetail('path.id', 'expected length <= '.ProgramId::MAX_LENGTH, $id)]);
        }

        return new ProgramId($id);
    }

    /**
     * @template T of RequestBody
     *
     * @param class-string<T> $type
     *
     * @return T
     */
    private function body(Request $request, string $type): RequestBody
    {
        try {
            $body = json_decode($request->getContent(), false, flags: \JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw Problem::badRequest('malformed JSON', [new ErrorDetail('body', $e->getMessage())]);
        }
        if (!$body instanceof \stdClass) {
            throw Problem::validation([new ErrorDetail('body', 'expected object', $body)]);
        }
        $fields = get_object_vars($body);

        $errors = [];
        foreach ($this->validator->validate($fields, $this->shapes[$type] ??= $type::shape()) as $violation) {
            $errors[] = self::errorDetail($violation);
        }
        if ([] !== $errors) {
            throw Problem::validation($errors);
        }

        return $this->denormalizer->denormalize($fields, $type);
    }

    /** "[price]" → "body.price"; the object itself → "body". */
    private static function errorDetail(ConstraintViolationInterface $violation): ErrorDetail
    {
        $path = $violation->getPropertyPath();
        $location = '' === $path ? 'body' : 'body.'.trim($path, '[]');
        $value = $violation->getInvalidValue();

        return new ErrorDetail($location, (string) $violation->getMessage(), \is_scalar($value) ? $value : null);
    }
}
