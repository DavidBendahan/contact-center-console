-- Runs once, on the first start of an empty MySQL volume.
-- The test suite uses its own database so `php artisan test` never wipes demo data.
CREATE DATABASE IF NOT EXISTS contact_center_test;
GRANT ALL PRIVILEGES ON contact_center_test.* TO 'app'@'%';
FLUSH PRIVILEGES;
