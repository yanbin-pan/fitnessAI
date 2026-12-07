CREATE TABLE `products` (
	`barcode` text PRIMARY KEY NOT NULL,
	`found` integer NOT NULL,
	`names` text NOT NULL,
	`brand` text NOT NULL,
	`unit` text NOT NULL,
	`serving_g` real,
	`pack_g` real,
	`beverage` integer NOT NULL,
	`drink` text,
	`per_100` text NOT NULL,
	`source` text NOT NULL,
	`fetched_at` text NOT NULL
);
