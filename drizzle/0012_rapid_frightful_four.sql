CREATE TABLE `stock_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`stock_transaction_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`expiry_date` text,
	`lot_number` text,
	`unit_cost_cents` integer,
	`source` text NOT NULL,
	`received_at` text NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_transaction_id`) REFERENCES `stock_transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stock_receipts_stock_transaction_id_unique` ON `stock_receipts` (`stock_transaction_id`);--> statement-breakpoint
CREATE INDEX `stock_receipts_product_id_idx` ON `stock_receipts` (`product_id`);