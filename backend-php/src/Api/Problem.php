<?php

declare(strict_types=1);

namespace App\Api;

use App\Api\Contract\ErrorDetail;
use App\Api\Contract\ErrorModel;
use App\Domain\Decimals;
use App\Domain\FieldError;
use App\Domain\InvalidInput;
use BcMath\Number;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** An error answer of the API, rendered as application/problem+json by ProblemListener. */
final class Problem extends HttpException
{
    /** @param list<ErrorDetail> $errors */
    private function __construct(int $status, string $detail, private readonly array $errors = [])
    {
        parent::__construct($status, $detail);
    }

    /** @param non-empty-list<ErrorDetail> $errors */
    public static function validation(array $errors): self
    {
        return new self(Response::HTTP_UNPROCESSABLE_ENTITY, 'validation failed', $errors);
    }

    public static function notFound(string $detail): self
    {
        return new self(Response::HTTP_NOT_FOUND, $detail);
    }

    /** @param list<ErrorDetail> $errors */
    public static function badRequest(string $detail, array $errors = []): self
    {
        return new self(Response::HTTP_BAD_REQUEST, $detail, $errors);
    }

    public static function of(int $status, string $detail): self
    {
        return new self($status, $detail);
    }

    /** Business-rule violations of the domain, located in the request body. */
    public static function fromDomain(InvalidInput $invalid): self
    {
        return self::validation(array_map(
            static fn (FieldError $e) => new ErrorDetail(
                'body.'.$e->field,
                $e->message,
                $e->value instanceof Number ? Decimals::plain($e->value) : $e->value,
            ),
            $invalid->errors,
        ));
    }

    public function toErrorModel(): ErrorModel
    {
        $status = $this->getStatusCode();
        // RFC 9110 renamed 422 "Unprocessable Content"; every backend here still says "Entity".
        $title = Response::HTTP_UNPROCESSABLE_ENTITY === $status ? 'Unprocessable Entity' : (Response::$statusTexts[$status] ?? 'Error');

        return new ErrorModel($status, $title, $this->getMessage(), [] === $this->errors ? null : $this->errors);
    }
}
