import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261206235538 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "omnibus_price_entry" ("id" text not null, "variant_id" text not null, "product_id" text not null, "currency_code" text not null, "price_list_id" text null, "region_id" text null, "amount" numeric not null, "source" text check ("source" in ('base', 'sale', 'override')) not null, "valid_from" timestamptz not null, "valid_to" timestamptz null, "raw_amount" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "omnibus_price_entry_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_deleted_at" ON "omnibus_price_entry" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_one_open_base" ON "omnibus_price_entry" ("variant_id", "currency_code") WHERE price_list_id IS NULL AND region_id IS NULL AND valid_to IS NULL AND deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_one_open_base_region" ON "omnibus_price_entry" ("variant_id", "currency_code", "region_id") WHERE price_list_id IS NULL AND region_id IS NOT NULL AND valid_to IS NULL AND deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_one_open_list" ON "omnibus_price_entry" ("variant_id", "currency_code", "price_list_id") WHERE price_list_id IS NOT NULL AND region_id IS NULL AND valid_to IS NULL AND deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_one_open_list_region" ON "omnibus_price_entry" ("variant_id", "currency_code", "price_list_id", "region_id") WHERE price_list_id IS NOT NULL AND region_id IS NOT NULL AND valid_to IS NULL AND deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_variant_currency" ON "omnibus_price_entry" ("variant_id", "currency_code", "valid_from") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_product" ON "omnibus_price_entry" ("product_id", "variant_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_omnibus_price_entry_price_list" ON "omnibus_price_entry" ("price_list_id", "variant_id") WHERE price_list_id IS NOT NULL AND deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "omnibus_price_entry" cascade;`);
  }

}
