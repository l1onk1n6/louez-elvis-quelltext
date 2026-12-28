import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it, mock } from "node:test";

// tsx loads these packages as CommonJS, whose `export *` names ESM cannot see
// (wie die v3-Tests: erst die Pakete nachbilden, dann die Module laden).
const require = createRequire(import.meta.url);
for (const name of ["@louez/types", "@louez/utils", "@louez/utils/sanitize-rich-text"]) {
  const namedExports: Record<string, unknown> = require(name);
  mock.module(name, { namedExports });
}

const { agentApiEnabled } = await import("./actor");
const { dashboardPathScope, menuAllowsDomain, menuAllowsScope } = await import("./menu-access");

describe("Elvis: Menuerechte auf der API", () => {
  it("Mitglied nur mit Reservierungen: Kunden lesen ja, schreiben nein", () => {
    const menus = ["home", "reservations"];
    assert.equal(menuAllowsDomain("member", menus, "customers", "read"), true);
    assert.equal(menuAllowsDomain("member", menus, "customers", "write"), false);
    assert.equal(menuAllowsDomain("member", menus, "products", "write"), false);
    assert.equal(menuAllowsDomain("member", menus, "reservations", "write"), true);
  });

  it("Mitglied ohne gesetzte Rechte = Start + Reservierungen", () => {
    assert.equal(menuAllowsDomain("member", null, "reservations", "read"), true);
    assert.equal(menuAllowsDomain("member", null, "analytics", "read"), false);
    assert.equal(menuAllowsDomain("member", null, "team", "read"), false);
  });

  it("Mitglied bekommt Statistik und Einstellungen-Schreiben nie", () => {
    const menus = ["analytics", "settings", "customers"];
    assert.equal(menuAllowsDomain("member", menus, "analytics", "read"), false);
    assert.equal(menuAllowsDomain("member", menus, "settings", "write"), false);
    // Rahmen-Lesen (Waehrung, Zeitzone) mit irgendeinem Menuepunkt
    assert.equal(menuAllowsDomain("member", menus, "settings", "read"), true);
    assert.equal(menuAllowsDomain("member", [], "settings", "read"), false);
  });

  it("owner und admin: alles", () => {
    for (const role of ["owner", "admin"] as const) {
      assert.equal(menuAllowsDomain(role, ["home"], "analytics", "read"), true);
      assert.equal(menuAllowsDomain(role, ["home"], "team", "write"), true);
    }
  });

  it("anyOf: einer der Bereiche genuegt", () => {
    assert.equal(
      menuAllowsScope("member", ["customers"], {
        domain: "settings",
        level: "write",
        anyOf: ["customers"],
      }),
      true,
    );
  });

  it("Pfad der aelteren Dashboard-Prozeduren", () => {
    assert.deepEqual(dashboardPathScope(["dashboard", "customers", "list"]), {
      domain: "customers",
      level: "read",
    });
    assert.deepEqual(dashboardPathScope(["customers", "get"]), {
      domain: "customers",
      level: "read",
    });
    assert.deepEqual(dashboardPathScope(["dashboard", "reservations", "recordPayment"]), {
      domain: "reservations",
      level: "write",
    });
    assert.equal(dashboardPathScope(["dashboard", "notifications", "list"]), null);
  });

  it("Agenten-API nur mit ELVIS_AGENT_API=on", () => {
    assert.equal(agentApiEnabled({}), false);
    assert.equal(agentApiEnabled({ ELVIS_AGENT_API: "1" }), false);
    assert.equal(agentApiEnabled({ ELVIS_AGENT_API: "on" }), true);
  });
});
