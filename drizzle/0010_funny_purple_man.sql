CREATE TABLE `receipt_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`shop_name` text NOT NULL,
	`address` text NOT NULL,
	`phone` text NOT NULL,
	`tax_id` text NOT NULL,
	`footer` text NOT NULL,
	`paper_width_mm` integer NOT NULL,
	`printer_name` text,
	`logo_filename` text,
	`updated_at` text NOT NULL
);
