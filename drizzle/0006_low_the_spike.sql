CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`phone` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_phone_unique` ON `members` (`phone`);--> statement-breakpoint
ALTER TABLE `sales` ADD `member_id` text REFERENCES members(id);--> statement-breakpoint
ALTER TABLE `sales` ADD `member_discount_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `sales_member_id_idx` ON `sales` (`member_id`);