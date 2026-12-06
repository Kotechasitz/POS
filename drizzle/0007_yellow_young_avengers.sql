CREATE TABLE `held_carts` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text,
	`member_id` text,
	`discount_mode` text NOT NULL,
	`discount_input` text NOT NULL,
	`items_json` text NOT NULL,
	`held_at` text NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
