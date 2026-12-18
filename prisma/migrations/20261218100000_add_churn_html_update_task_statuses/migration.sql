-- Нові task-статуси churn_15_html_update і churn_30_html_update (аналог
-- welcome_email_html_update / system_email_html_update). Лише додає значення
-- enum, нічого не видаляє.
-- Нові значення enum не можна використати в тій самій транзакції, тому CHECK
-- з ними окремо, у міграції 20261218100100_churn_html_update_check.
ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'churn_15_html_update';
ALTER TYPE "task_status" ADD VALUE IF NOT EXISTS 'churn_30_html_update';
