ALTER TABLE `sales` ADD `bill_number` integer;--> statement-breakpoint
UPDATE `sales` SET `bill_number` = `numbered`.`rn` FROM (SELECT `id`, ROW_NUMBER() OVER (ORDER BY `created_at`, `id`) AS `rn` FROM `sales`) AS `numbered` WHERE `numbered`.`id` = `sales`.`id`;--> statement-breakpoint
CREATE UNIQUE INDEX `sales_bill_number_unique` ON `sales` (`bill_number`);