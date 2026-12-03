# PHP-FPM image for the Laravel API, the queue worker and the scheduler.
FROM php:8.3-fpm-alpine

# phpredis is fetched as a pinned source tarball and compiled with the other extensions.
# (The `pecl` client is avoided on purpose: it is slower, and pecl.php.net can refuse its
# HTTP/1.0 downloads with "426 Upgrade Required".)
ARG PHPREDIS_VERSION=6.3.0

RUN apk add --no-cache icu-libs libzip mysql-client \
 && apk add --no-cache --virtual .build-deps $PHPIZE_DEPS icu-dev libzip-dev linux-headers \
 && docker-php-source extract \
 && mkdir -p /usr/src/php/ext/redis \
 && curl -fsSL "https://pecl.php.net/get/redis-${PHPREDIS_VERSION}.tgz" | tar xz --strip-components=1 -C /usr/src/php/ext/redis \
 && docker-php-ext-install -j"$(nproc)" pdo_mysql intl zip pcntl opcache redis \
 && docker-php-source delete \
 && apk del .build-deps

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY docker/php/php.ini /usr/local/etc/php/conf.d/app.ini
COPY docker/php/entrypoint.sh /usr/local/bin/entrypoint

WORKDIR /var/www/html
ENTRYPOINT ["entrypoint"]
CMD ["php-fpm"]
