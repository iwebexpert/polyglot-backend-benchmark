<?php

declare(strict_types=1);

namespace App\Api\Http;

use App\Api\Problem;
use App\Domain\InvalidInput;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Event\ExceptionEvent;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\HttpKernel\KernelEvents;
use Symfony\Component\Serializer\SerializerInterface;

/**
 * Every error leaves the API as RFC 9457 problem details. Runs after Symfony's ErrorListener
 * has logged the exception (priority 0; expected errors are logged at debug level, see
 * framework.exceptions) and replaces its HTML/JSON error page (priority -128).
 */
#[AsEventListener(event: KernelEvents::EXCEPTION, priority: -64)]
final readonly class ProblemListener
{
    public function __construct(private SerializerInterface $serializer)
    {
    }

    public function __invoke(ExceptionEvent $event): void
    {
        $problem = self::problem($event->getThrowable());
        $event->setResponse(new JsonResponse(
            $this->serializer->serialize($problem->toErrorModel(), 'json'),
            $problem->getStatusCode(),
            ['Content-Type' => 'application/problem+json'],
            json: true,
        ));
    }

    private static function problem(\Throwable $e): Problem
    {
        return match (true) {
            $e instanceof Problem => $e,
            $e instanceof InvalidInput => Problem::fromDomain($e),
            $e instanceof NotFoundHttpException => Problem::notFound('no such endpoint'),
            $e instanceof MethodNotAllowedHttpException => Problem::of(Response::HTTP_METHOD_NOT_ALLOWED, 'method not allowed'),
            $e instanceof HttpExceptionInterface => Problem::of($e->getStatusCode(), Response::$statusTexts[$e->getStatusCode()] ?? 'error'),
            // Internals stay private: the exception was logged, its message is not sent.
            default => Problem::of(Response::HTTP_INTERNAL_SERVER_ERROR, 'internal error'),
        };
    }
}
