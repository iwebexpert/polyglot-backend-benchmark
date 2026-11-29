<?php

declare(strict_types=1);

namespace App\Api\Docs;

use App\Domain\PropertyType;
use App\Domain\ReasonCode;
use Nelmio\ApiDocBundle\Model\Model;
use Nelmio\ApiDocBundle\ModelDescriber\EnumModelDescriber;
use Nelmio\ApiDocBundle\ModelDescriber\ModelDescriberInterface;
use OpenApi\Annotations\Schema;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\TypeInfo\Type\ObjectType;

/**
 * The domain enums as named components with a description. The domain carries no documentation
 * attributes, so the descriptions live here; Nelmio's own enum describer (priority 100) lists
 * the values.
 */
#[AutoconfigureTag('nelmio_api_doc.model_describer', ['priority' => 200])]
final class EnumDescriber implements ModelDescriberInterface
{
    private const array DESCRIPTIONS = [
        PropertyType::class => '`new_building` — primary market, `secondary` — resale.',
        ReasonCode::class => 'Machine-readable reason why a program is unavailable.',
    ];

    public function describe(Model $model, Schema $schema): void
    {
        (new EnumModelDescriber())->describe($model, $schema);
        $schema->description = self::DESCRIPTIONS[self::className($model)];
    }

    public function supports(Model $model): bool
    {
        return isset(self::DESCRIPTIONS[self::className($model)]);
    }

    private static function className(Model $model): string
    {
        $type = $model->getTypeInfo();

        return $type instanceof ObjectType ? $type->getClassName() : '';
    }
}
