-- Runs once, on the first start of an empty MySQL volume.
--
-- The test suite gets its own database AND its own account. `app_test` can reach only
-- contact_center_test, and `app` cannot reach it at all, so no test, misconfiguration or
-- bug in test code can drop, truncate or read the demo data: MySQL refuses it.
-- PROCESS (global, read-only) lets the concurrency test read InnoDB's deadlock counter.
CREATE DATABASE IF NOT EXISTS contact_center_test;
CREATE USER IF NOT EXISTS 'app_test'@'%' IDENTIFIED BY 'secret_test';
GRANT ALL PRIVILEGES ON contact_center_test.* TO 'app_test'@'%';
GRANT PROCESS ON *.* TO 'app_test'@'%';
FLUSH PRIVILEGES;
