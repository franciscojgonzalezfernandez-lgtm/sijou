import { describe, expect, it } from "vitest";

import { AUDITED_ENTITIES, SERVER_AUDITED } from "@/domain/audit/entities";
import { Announcement } from "@/globals/Announcement";
import { Home } from "@/globals/Home";
import { Settings } from "@/globals/Settings";
import { Shipping } from "@/globals/Shipping";

import { auditedEntities } from "./audit";
import { AuditLog } from "./AuditLog";
import { Ingredients } from "./Ingredients";
import { Posts } from "./Posts";
import { PostTopics } from "./PostTopics";
import { Lots } from "./Lots";
import { Pages } from "./Pages";
import { Products } from "./Products";
import { Promotions } from "./Promotions";
import { Variants } from "./Variants";

describe("audited entities (F-018 CA-3)", () => {
  it("every audited collection or global has a label in the audit log, and the other way round", () => {
    expect([
      Products.slug,
      Variants.slug,
      Lots.slug,
      Promotions.slug,
      Settings.slug,
      Home.slug,
      Announcement.slug,
      Shipping.slug,
      Pages.slug,
      Ingredients.slug,
      Posts.slug,
      PostTopics.slug,
    ]).toEqual([
      "products",
      "variants",
      "lots",
      "promotions",
      "settings",
      "home",
      "announcement",
      "shipping",
      "pages",
      "ingredients",
      "posts",
      "post-topics",
    ]);
    expect([...auditedEntities, ...SERVER_AUDITED].sort()).toEqual(
      Object.keys(AUDITED_ENTITIES).sort(),
    );
    const entity = AuditLog.fields
      .flatMap((field) => ("fields" in field ? field.fields : [field]))
      .find((field) => "name" in field && field.name === "entity");
    expect(
      entity && "options" in entity
        ? entity.options.map((o) => (o as { value: string }).value)
        : [],
    ).toEqual(Object.keys(AUDITED_ENTITIES));
  });
});
