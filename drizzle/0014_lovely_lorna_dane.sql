CREATE TABLE `stock_count_items` (
	`id` text PRIMARY KEY NOT NULL,
	`count_id` text NOT NULL,
	`product_id` text NOT NULL,
	`system_quantity` integer NOT NULL,
	`counted_quantity` integer NOT NULL,
	`stock_transaction_id` text,
	FOREIGN KEY (`count_id`) REFERENCES `stock_counts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_transaction_id`) REFERENCES `stock_transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stock_count_items_stock_transaction_id_unique` ON `stock_count_items` (`stock_transaction_id`);--> statement-breakpoint
CREATE INDEX `stock_count_items_count_id_idx` ON `stock_count_items` (`count_id`);--> statement-breakpoint
CREATE TABLE `stock_counts` (
	`id` text PRIMARY KEY NOT NULL,
	`note` text,
	`started_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stock_write_offs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`stock_transaction_id` text NOT NULL,
	`receipt_id` text,
	`quantity` integer NOT NULL,
	`reason` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_transaction_id`) REFERENCES `stock_transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_id`) REFERENCES `stock_receipts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stock_write_offs_stock_transaction_id_unique` ON `stock_write_offs` (`stock_transaction_id`);--> statement-breakpoint
CREATE INDEX `stock_write_offs_receipt_id_idx` ON `stock_write_offs` (`receipt_id`);--> statement-breakpoint
CREATE INDEX `stock_write_offs_product_id_idx` ON `stock_write_offs` (`product_id`);--> statement-breakpoint
CREATE INDEX `stock_write_offs_created_at_idx` ON `stock_write_offs` (`created_at`);