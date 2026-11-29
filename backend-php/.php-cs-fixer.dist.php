<?php

declare(strict_types=1);

// The Symfony coding standard (https://cs.symfony.com), plus strict types in every file.
return new PhpCsFixer\Config()
    ->setRiskyAllowed(true)
    ->setRules([
        '@Symfony' => true,
        '@Symfony:risky' => true,
        'declare_strict_types' => true,
    ])
    ->setFinder(PhpCsFixer\Finder::create()->in(__DIR__)->exclude(['var', 'vendor'])->notPath('config/reference.php')->append([__DIR__.'/bin/console']));
