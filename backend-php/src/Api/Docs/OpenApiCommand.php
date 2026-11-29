<?php

declare(strict_types=1);

namespace App\Api\Docs;

use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/** bin/console app:openapi > openapi.json: the document the server serves at /openapi.json. */
#[AsCommand(name: 'app:openapi', description: 'Print the OpenAPI document as JSON')]
final readonly class OpenApiCommand
{
    public function __construct(private OpenApiDocument $openApi)
    {
    }

    public function __invoke(OutputInterface $output): int
    {
        $output->write($this->openApi->toJson(), options: OutputInterface::OUTPUT_RAW);

        return Command::SUCCESS;
    }
}
