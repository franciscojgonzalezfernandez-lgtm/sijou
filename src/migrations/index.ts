import * as migration_20261123_214301_initial from './20261123_214301_initial';
import * as migration_20261124_021434_products from './20261124_021434_products';
import * as migration_20261126_213452_variants_gallery from './20261126_213452_variants_gallery';
import * as migration_20261126_213645_media_thumbnail from './20261126_213645_media_thumbnail';
import * as migration_20261127_114944_settings_audit from './20261127_114944_settings_audit';
import * as migration_20261127_123512_categories_collections from './20261127_123512_categories_collections';
import * as migration_20261128_113103_stock_lots from './20261128_113103_stock_lots';
import * as migration_20261128_225502_public_structure from './20261128_225502_public_structure';
import * as migration_20261129_124454_listings from './20261129_124454_listings';
import * as migration_20261129_223647_demo_key from './20261129_223647_demo_key';
import * as migration_20261130_185337_add_promotions from './20261130_185337_add_promotions';
import * as migration_20261201_161146_add_packs from './20261201_161146_add_packs';
import * as migration_20261202_105302_add_packaging_kind from './20261202_105302_add_packaging_kind';
import * as migration_20261204_223908_add_home from './20261204_223908_add_home';
import * as migration_20261205_175259_add_seo_og_slug_history from './20261205_175259_add_seo_og_slug_history';
import * as migration_20261205_190750_add_shipping from './20261205_190750_add_shipping';
import * as migration_20261206_140306_add_emails from './20261206_140306_add_emails';
import * as migration_20261214_200212_add_season from './20261214_200212_add_season';
import * as migration_20261214_210405_add_orders from './20261214_210405_add_orders';
import * as migration_20261215_173510_add_order_management from './20261215_173510_add_order_management';
import * as migration_20261216_000622_add_order_lifecycle_emails from './20261216_000622_add_order_lifecycle_emails';
import * as migration_20261216_021803_add_pages from './20261216_021803_add_pages';
import * as migration_20261216_023823_contact_emails from './20261216_023823_contact_emails';
import * as migration_20261216_031126_add_blog from './20261216_031126_add_blog';
import * as migration_20261216_032847_add_legal_pages from './20261216_032847_add_legal_pages';
import * as migration_20261216_033626_customer_accounts from './20261216_033626_customer_accounts';
import * as migration_20261216_060012_wishlist from './20261216_060012_wishlist';
import * as migration_20261216_070534_restock_notices from './20261216_070534_restock_notices';
import * as migration_20261216_070740_restock_email from './20261216_070740_restock_email';
import * as migration_20261217_082414_stock_offers from './20261217_082414_stock_offers';
import * as migration_20261220_232727_customer_addresses from './20261220_232727_customer_addresses';
import * as migration_20261220_234524_order_exchanges from './20261220_234524_order_exchanges';
import * as migration_20261221_005816_order_refunds from './20261221_005816_order_refunds';
import * as migration_20261221_011934_credit_movements from './20261221_011934_credit_movements';
import * as migration_20261221_013220_order_credit from './20261221_013220_order_credit';
import * as migration_20261221_024824_order_line_offer from './20261221_024824_order_line_offer';
import * as migration_20261221_030422_refund_credit from './20261221_030422_refund_credit';
import * as migration_20261221_042017_order_edits from './20261221_042017_order_edits';
import * as migration_20261221_050813_order_payments from './20261221_050813_order_payments';
import * as migration_20261224_181832_reservations from './20261224_181832_reservations';
import * as migration_20261225_232902_reservation_choices from './20261225_232902_reservation_choices';

export const migrations = [
  {
    up: migration_20261123_214301_initial.up,
    down: migration_20261123_214301_initial.down,
    name: '20261123_214301_initial',
  },
  {
    up: migration_20261124_021434_products.up,
    down: migration_20261124_021434_products.down,
    name: '20261124_021434_products',
  },
  {
    up: migration_20261126_213452_variants_gallery.up,
    down: migration_20261126_213452_variants_gallery.down,
    name: '20261126_213452_variants_gallery',
  },
  {
    up: migration_20261126_213645_media_thumbnail.up,
    down: migration_20261126_213645_media_thumbnail.down,
    name: '20261126_213645_media_thumbnail',
  },
  {
    up: migration_20261127_114944_settings_audit.up,
    down: migration_20261127_114944_settings_audit.down,
    name: '20261127_114944_settings_audit',
  },
  {
    up: migration_20261127_123512_categories_collections.up,
    down: migration_20261127_123512_categories_collections.down,
    name: '20261127_123512_categories_collections',
  },
  {
    up: migration_20261128_113103_stock_lots.up,
    down: migration_20261128_113103_stock_lots.down,
    name: '20261128_113103_stock_lots',
  },
  {
    up: migration_20261128_225502_public_structure.up,
    down: migration_20261128_225502_public_structure.down,
    name: '20261128_225502_public_structure',
  },
  {
    up: migration_20261129_124454_listings.up,
    down: migration_20261129_124454_listings.down,
    name: '20261129_124454_listings',
  },
  {
    up: migration_20261129_223647_demo_key.up,
    down: migration_20261129_223647_demo_key.down,
    name: '20261129_223647_demo_key',
  },
  {
    up: migration_20261130_185337_add_promotions.up,
    down: migration_20261130_185337_add_promotions.down,
    name: '20261130_185337_add_promotions',
  },
  {
    up: migration_20261201_161146_add_packs.up,
    down: migration_20261201_161146_add_packs.down,
    name: '20261201_161146_add_packs',
  },
  {
    up: migration_20261202_105302_add_packaging_kind.up,
    down: migration_20261202_105302_add_packaging_kind.down,
    name: '20261202_105302_add_packaging_kind',
  },
  {
    up: migration_20261204_223908_add_home.up,
    down: migration_20261204_223908_add_home.down,
    name: '20261204_223908_add_home',
  },
  {
    up: migration_20261205_175259_add_seo_og_slug_history.up,
    down: migration_20261205_175259_add_seo_og_slug_history.down,
    name: '20261205_175259_add_seo_og_slug_history',
  },
  {
    up: migration_20261205_190750_add_shipping.up,
    down: migration_20261205_190750_add_shipping.down,
    name: '20261205_190750_add_shipping',
  },
  {
    up: migration_20261206_140306_add_emails.up,
    down: migration_20261206_140306_add_emails.down,
    name: '20261206_140306_add_emails',
  },
  {
    up: migration_20261214_200212_add_season.up,
    down: migration_20261214_200212_add_season.down,
    name: '20261214_200212_add_season',
  },
  {
    up: migration_20261214_210405_add_orders.up,
    down: migration_20261214_210405_add_orders.down,
    name: '20261214_210405_add_orders',
  },
  {
    up: migration_20261215_173510_add_order_management.up,
    down: migration_20261215_173510_add_order_management.down,
    name: '20261215_173510_add_order_management',
  },
  {
    up: migration_20261216_000622_add_order_lifecycle_emails.up,
    down: migration_20261216_000622_add_order_lifecycle_emails.down,
    name: '20261216_000622_add_order_lifecycle_emails',
  },
  {
    up: migration_20261216_021803_add_pages.up,
    down: migration_20261216_021803_add_pages.down,
    name: '20261216_021803_add_pages',
  },
  {
    up: migration_20261216_023823_contact_emails.up,
    down: migration_20261216_023823_contact_emails.down,
    name: '20261216_023823_contact_emails',
  },
  {
    up: migration_20261216_031126_add_blog.up,
    down: migration_20261216_031126_add_blog.down,
    name: '20261216_031126_add_blog',
  },
  {
    up: migration_20261216_032847_add_legal_pages.up,
    down: migration_20261216_032847_add_legal_pages.down,
    name: '20261216_032847_add_legal_pages',
  },
  {
    up: migration_20261216_033626_customer_accounts.up,
    down: migration_20261216_033626_customer_accounts.down,
    name: '20261216_033626_customer_accounts',
  },
  {
    up: migration_20261216_060012_wishlist.up,
    down: migration_20261216_060012_wishlist.down,
    name: '20261216_060012_wishlist',
  },
  {
    up: migration_20261216_070534_restock_notices.up,
    down: migration_20261216_070534_restock_notices.down,
    name: '20261216_070534_restock_notices',
  },
  {
    up: migration_20261216_070740_restock_email.up,
    down: migration_20261216_070740_restock_email.down,
    name: '20261216_070740_restock_email',
  },
  {
    up: migration_20261217_082414_stock_offers.up,
    down: migration_20261217_082414_stock_offers.down,
    name: '20261217_082414_stock_offers',
  },
  {
    up: migration_20261220_232727_customer_addresses.up,
    down: migration_20261220_232727_customer_addresses.down,
    name: '20261220_232727_customer_addresses',
  },
  {
    up: migration_20261220_234524_order_exchanges.up,
    down: migration_20261220_234524_order_exchanges.down,
    name: '20261220_234524_order_exchanges',
  },
  {
    up: migration_20261221_005816_order_refunds.up,
    down: migration_20261221_005816_order_refunds.down,
    name: '20261221_005816_order_refunds',
  },
  {
    up: migration_20261221_011934_credit_movements.up,
    down: migration_20261221_011934_credit_movements.down,
    name: '20261221_011934_credit_movements',
  },
  {
    up: migration_20261221_013220_order_credit.up,
    down: migration_20261221_013220_order_credit.down,
    name: '20261221_013220_order_credit',
  },
  {
    up: migration_20261221_024824_order_line_offer.up,
    down: migration_20261221_024824_order_line_offer.down,
    name: '20261221_024824_order_line_offer',
  },
  {
    up: migration_20261221_030422_refund_credit.up,
    down: migration_20261221_030422_refund_credit.down,
    name: '20261221_030422_refund_credit',
  },
  {
    up: migration_20261221_042017_order_edits.up,
    down: migration_20261221_042017_order_edits.down,
    name: '20261221_042017_order_edits',
  },
  {
    up: migration_20261221_050813_order_payments.up,
    down: migration_20261221_050813_order_payments.down,
    name: '20261221_050813_order_payments',
  },
  {
    up: migration_20261224_181832_reservations.up,
    down: migration_20261224_181832_reservations.down,
    name: '20261224_181832_reservations',
  },
  {
    up: migration_20261225_232902_reservation_choices.up,
    down: migration_20261225_232902_reservation_choices.down,
    name: '20261225_232902_reservation_choices'
  },
];
