<?php

declare(strict_types=1);

// opcache.preload (frankenphp/conf.d/20-app.prod.ini): the classes Symfony lists when it warms up the cache.
if (file_exists(dirname(__DIR__).'/var/cache/prod/App_KernelProdContainer.preload.php')) {
    require dirname(__DIR__).'/var/cache/prod/App_KernelProdContainer.preload.php';
}
