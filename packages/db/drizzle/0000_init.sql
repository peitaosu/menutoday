CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`password` text,
	`access_token` text,
	`refresh_token` text,
	`access_token_expires_at` text,
	`refresh_token_expires_at` text,
	`scope` text,
	`id_token` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_provider_account_uidx` ON `accounts` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE TABLE `canonical_foods` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`pagoda_group` text NOT NULL,
	`allergen_groups` text DEFAULT '[]' NOT NULL,
	`nutrition_id` text,
	`market_aisle` text DEFAULT 'other' NOT NULL,
	`default_state` text DEFAULT 'raw' NOT NULL,
	FOREIGN KEY (`nutrition_id`) REFERENCES `nutritions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `canonical_foods_name_unique` ON `canonical_foods` (`name`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`kind` text DEFAULT 'recipe_idea' NOT NULL,
	`name` text NOT NULL,
	`narration` text,
	`source_url` text,
	`payload` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `families` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `family_members` (
	`family_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`joined_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `family_members_user_id_uidx` ON `family_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `food_aliases` (
	`alias` text PRIMARY KEY NOT NULL,
	`food_id` text NOT NULL,
	`source` text NOT NULL,
	`unit_name` text,
	`grams_per_unit` real,
	`input_state` text,
	`created_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`food_id`) REFERENCES `canonical_foods`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `food_aliases_food_id_idx` ON `food_aliases` (`food_id`);--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`token` text NOT NULL,
	`created_by` text,
	`expires_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_unique` ON `invitations` (`token`);--> statement-breakpoint
CREATE INDEX `invitations_family_id_idx` ON `invitations` (`family_id`);--> statement-breakpoint
CREATE TABLE `job_runs` (
	`job_name` text NOT NULL,
	`run_key` text NOT NULL,
	`ran_at` text NOT NULL,
	`status` text NOT NULL,
	`detail` text,
	PRIMARY KEY(`job_name`, `run_key`)
);
--> statement-breakpoint
CREATE TABLE `log_batches` (
	`request_id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`fingerprint` text NOT NULL,
	`response_body` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `log_batches_created_at_idx` ON `log_batches` (`created_at`);--> statement-breakpoint
CREATE TABLE `meal_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`request_id` text,
	`member_id` text,
	`name` text NOT NULL,
	`recipe_id` text,
	`date` text NOT NULL,
	`meal` text NOT NULL,
	`servings_eaten` real DEFAULT 1 NOT NULL,
	`rating` integer,
	`note` text,
	`nutrition_snapshot` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`request_id`) REFERENCES `log_batches`(`request_id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`member_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `meal_logs_date_meal_idx` ON `meal_logs` (`date`,`meal`);--> statement-breakpoint
CREATE INDEX `meal_logs_recipe_date_idx` ON `meal_logs` (`recipe_id`,`date`);--> statement-breakpoint
CREATE TABLE `meal_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`menu_id` text NOT NULL,
	`slot` text NOT NULL,
	`recipe_id` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`servings_override` real,
	`reasons` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`menu_id`) REFERENCES `menus`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_plans_menu_slot_recipe_uidx` ON `meal_plans` (`menu_id`,`slot`,`recipe_id`);--> statement-breakpoint
CREATE TABLE `memories` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`content` text NOT NULL,
	`evidence_quote` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `menu_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`menu_id` text NOT NULL,
	`version` integer NOT NULL,
	`snapshot` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`menu_id`) REFERENCES `menus`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menu_versions_menu_version_uidx` ON `menu_versions` (`menu_id`,`version`);--> statement-breakpoint
CREATE TABLE `menus` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`date` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`current_version` integer DEFAULT 1 NOT NULL,
	`servings_scale` real DEFAULT 1 NOT NULL,
	`pinned_at` text,
	`updated_by` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menus_family_date_uidx` ON `menus` (`family_id`,`date`);--> statement-breakpoint
CREATE TABLE `nutritions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kcal` real NOT NULL,
	`protein` real,
	`carbs` real,
	`fat` real,
	`sodium_mg` real,
	`edible_ratio` real DEFAULT 1 NOT NULL,
	`rehydration_factor` real DEFAULT 1 NOT NULL,
	`density_g_per_ml` real,
	`per_piece_g` real,
	`source_code` text NOT NULL,
	`source_url` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nutritions_name_unique` ON `nutritions` (`name`);--> statement-breakpoint
CREATE TABLE `pantry` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`food_id` text,
	`name` text NOT NULL,
	`grams` real,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `canonical_foods`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pantry_owner_food_uidx` ON `pantry` (`owner_user_id`,`food_id`) WHERE "pantry"."food_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `recipe_ingredients` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`food_id` text,
	`raw_name` text NOT NULL,
	`raw_amount_text` text DEFAULT '' NOT NULL,
	`raw_unit` text DEFAULT '' NOT NULL,
	`grams` real,
	`input_state` text DEFAULT 'raw' NOT NULL,
	`kcal_per_100g_override` real,
	`group_label` text,
	`optional` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`food_id`) REFERENCES `canonical_foods`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `recipe_ingredients_recipe_sort_idx` ON `recipe_ingredients` (`recipe_id`,`sort`);--> statement-breakpoint
CREATE INDEX `recipe_ingredients_food_id_idx` ON `recipe_ingredients` (`food_id`);--> statement-breakpoint
CREATE TABLE `recipe_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`recipe_id` text NOT NULL,
	`webp_path` text NOT NULL,
	`thumb_path` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`sha256` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recipe_photos_recipe_sort_idx` ON `recipe_photos` (`recipe_id`,`sort`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`dish_role` text NOT NULL,
	`is_alcoholic` integer DEFAULT 0 NOT NULL,
	`prep_minutes` integer,
	`cook_minutes` integer,
	`servings` integer DEFAULT 2 NOT NULL,
	`seasons` text DEFAULT '[]' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`favorite` integer DEFAULT 0 NOT NULL,
	`payload` text NOT NULL,
	`source_name` text,
	`source_url` text,
	`source_raw` text,
	`owner_user_id` text,
	`seed_key` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_seed_key_unique` ON `recipes` (`seed_key`);--> statement-breakpoint
CREATE INDEX `recipes_name_idx` ON `recipes` (`name`);--> statement-breakpoint
CREATE INDEX `recipes_dish_role_idx` ON `recipes` (`dish_role`);--> statement-breakpoint
CREATE INDEX `recipes_cook_minutes_idx` ON `recipes` (`cook_minutes`);--> statement-breakpoint
CREATE INDEX `recipes_favorite_idx` ON `recipes` (`favorite`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`expires_at` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_unique` ON `sessions` (`token`);--> statement-breakpoint
CREATE TABLE `settings` (
	`family_id` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `shares` (
	`token` text PRIMARY KEY NOT NULL,
	`menu_version_id` text NOT NULL,
	`expires_at` text,
	`revoked_at` text,
	`created_by` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`menu_version_id`) REFERENCES `menu_versions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `shares_menu_version_id_idx` ON `shares` (`menu_version_id`);--> statement-breakpoint
CREATE TABLE `shopping_checks` (
	`family_id` text NOT NULL,
	`date` text NOT NULL,
	`food_key` text NOT NULL,
	`checked` integer DEFAULT 0 NOT NULL,
	`client_ts` integer DEFAULT 0 NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`family_id`, `date`, `food_key`),
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`avatar_style` text,
	`avatar_seed` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verifications_identifier_idx` ON `verifications` (`identifier`);
--> statement-breakpoint
CREATE VIRTUAL TABLE IF NOT EXISTS recipes_fts USING fts5(
  recipe_id UNINDEXED,
  name,
  ingredients_text,
  steps_text,
  tags_text,
  tokenize = 'trigram'
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipes_fts_ai AFTER INSERT ON recipes BEGIN
  INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
  VALUES (
    NEW.id,
    NEW.name,
    COALESCE((
      SELECT group_concat(ri.raw_name || ' ' || COALESCE(cf.name, ''), ' ')
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = NEW.id
    ), ''),
    COALESCE(NEW.payload, ''),
    COALESCE(NEW.tags, '')
  );
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipes_fts_ad AFTER DELETE ON recipes BEGIN
  DELETE FROM recipes_fts WHERE recipe_id = OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipes_fts_au AFTER UPDATE OF name, payload, tags ON recipes BEGIN
  DELETE FROM recipes_fts WHERE recipe_id = OLD.id;
  INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
  VALUES (
    NEW.id,
    NEW.name,
    COALESCE((
      SELECT group_concat(ri.raw_name || ' ' || COALESCE(cf.name, ''), ' ')
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = NEW.id
    ), ''),
    COALESCE(NEW.payload, ''),
    COALESCE(NEW.tags, '')
  );
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipe_ingredients_fts_ai AFTER INSERT ON recipe_ingredients BEGIN
  DELETE FROM recipes_fts WHERE recipe_id = NEW.recipe_id;
  INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
  SELECT
    r.id,
    r.name,
    COALESCE((
      SELECT group_concat(ri.raw_name || ' ' || COALESCE(cf.name, ''), ' ')
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = r.id
    ), ''),
    COALESCE(r.payload, ''),
    COALESCE(r.tags, '')
  FROM recipes r
  WHERE r.id = NEW.recipe_id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipe_ingredients_fts_au AFTER UPDATE OF raw_name, food_id ON recipe_ingredients BEGIN
  DELETE FROM recipes_fts WHERE recipe_id = NEW.recipe_id;
  INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
  SELECT
    r.id,
    r.name,
    COALESCE((
      SELECT group_concat(ri.raw_name || ' ' || COALESCE(cf.name, ''), ' ')
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = r.id
    ), ''),
    COALESCE(r.payload, ''),
    COALESCE(r.tags, '')
  FROM recipes r
  WHERE r.id = NEW.recipe_id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipe_ingredients_fts_ad AFTER DELETE ON recipe_ingredients BEGIN
  DELETE FROM recipes_fts WHERE recipe_id = OLD.recipe_id;
  INSERT INTO recipes_fts (recipe_id, name, ingredients_text, steps_text, tags_text)
  SELECT
    r.id,
    r.name,
    COALESCE((
      SELECT group_concat(ri.raw_name || ' ' || COALESCE(cf.name, ''), ' ')
      FROM recipe_ingredients ri
      LEFT JOIN canonical_foods cf ON cf.id = ri.food_id
      WHERE ri.recipe_id = r.id
    ), ''),
    COALESCE(r.payload, ''),
    COALESCE(r.tags, '')
  FROM recipes r
  WHERE r.id = OLD.recipe_id;
END;
