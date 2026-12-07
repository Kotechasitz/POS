CREATE TABLE `product_repacks` (
	`bulk_product_id` text PRIMARY KEY NOT NULL,
	`unit_product_id` text NOT NULL,
	`units_per_bulk` integer NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`bulk_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`unit_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
