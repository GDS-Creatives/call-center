"use client";

import React, { useState } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { FormField } from "@/components/ui/form-field";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabTrigger, TabContent } from "@/components/ui/tabs";
import { FilterBar, FilterGroup, FilterButton } from "@/components/ui/filter-bar";
import { Sheet } from "@/components/ui/sheet";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Sidebar } from "@/components/ui/sidebar";
import { NavItem } from "@/components/ui/nav-item";
import Link from "next/link";

export default function DevUiPage() {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState("overview");

  return (
    <div style={{ padding: "var(--space-8)", maxWidth: "1280px", margin: "0 auto" }}>
      <PageHeader
        title="Dev UI Gallery"
        subtitle="Every primitive in every state — review in one place"
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)" }}>
            <ThemeToggle />
            <Link href="/dashboard" className="btn">Back to Dashboard</Link>
          </div>
        }
      />

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          Card
        </h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "var(--space-4)" }}>
          <Card variant="default" style={{ border: "1px solid var(--line)" }}>
            <CardHeader>
              <CardTitle>Default Card</CardTitle>
            </CardHeader>
            <CardContent>24px padding, 12px radius, flat surface.</CardContent>
          </Card>
          <Card variant="spacious">
            <CardHeader>
              <CardTitle>Spacious Card</CardTitle>
            </CardHeader>
            <CardContent>32px padding for page-level containers.</CardContent>
          </Card>
          <Card variant="flush">
            <CardHeader>
              <CardTitle>Flush Card</CardTitle>
            </CardHeader>
            <CardContent>0 padding — wraps tables, header gets its own padding.</CardContent>
          </Card>
        </div>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          StatCard
        </h2>
        <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap" }}>
          <StatCard label="Total Calls" value="1,244" delta="+12%" accent="blue" />
          <StatCard label="Revenue" value="$45,320" delta="+8.4%" accent="amber" />
          <StatCard label="Active Agents" value="23" delta="+2" accent="purple" />
          <StatCard label="Conversion" value="14.2%" delta="-1.1%" accent="red" />
        </div>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          Badge
        </h2>
        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <Badge>Default</Badge>
          <Badge variant="success">Success</Badge>
          <Badge variant="warning">Warning</Badge>
          <Badge variant="error">Error</Badge>
          <Badge variant="info">Info</Badge>
          <Badge variant="purple">Purple</Badge>
        </div>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          Tabs
        </h2>
        <Tabs value={tab} onValueChange={setTab}>
          <TabTrigger value="overview">Overview</TabTrigger>
          <TabTrigger value="calls">Calls</TabTrigger>
          <TabTrigger value="settings">Settings</TabTrigger>
          <TabContent value="overview">
            <p>Overview content — active tab renders here.</p>
          </TabContent>
          <TabContent value="calls">
            <p>Calls content — switch tabs to see.</p>
          </TabContent>
          <TabContent value="settings">
            <p>Settings content — URL-synced, keyboard-navigable.</p>
          </TabContent>
        </Tabs>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          FilterBar
        </h2>
        <FilterBar>
          <FilterGroup label="Status">
            <FilterButton active>All</FilterButton>
            <FilterButton>Converted</FilterButton>
            <FilterButton>Pending</FilterButton>
          </FilterGroup>
          <FilterGroup label="Campaign">
            <FilterButton active>All</FilterButton>
            <FilterButton>FE-TV</FilterButton>
            <FilterButton>Med-Radio</FilterButton>
          </FilterGroup>
        </FilterBar>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          FormField
        </h2>
        <div style={{ maxWidth: "400px", display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
          <FormField label="Full name" hint="Enter your full name" required>
            <input
              type="text"
              placeholder="John Doe"
              style={{
                padding: "var(--space-3) var(--space-4)",
                border: "1px solid var(--line)",
                borderRadius: "var(--radius-input)",
                background: "var(--panel)",
                color: "var(--ink)",
                font: "var(--text-md) var(--sans)",
                width: "100%",
                boxSizing: "border-box",
              }}
            />
          </FormField>
          <FormField label="Email" error="Invalid email address">
            <input
              type="email"
              placeholder="you@example.com"
              style={{
                padding: "var(--space-3) var(--space-4)",
                border: "1px solid var(--error)",
                borderRadius: "var(--radius-input)",
                background: "var(--panel)",
                color: "var(--ink)",
                font: "var(--text-md) var(--sans)",
                width: "100%",
                boxSizing: "border-box",
              }}
            />
          </FormField>
        </div>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          Sheet
        </h2>
        <button
          onClick={() => setSheetOpen(true)}
          className="btn"
          style={{
            padding: "var(--space-3) var(--space-5)",
            border: "1px solid var(--line)",
            background: "transparent",
            color: "var(--ink)",
            borderRadius: "var(--radius-input)",
            cursor: "pointer",
          }}
        >
          Open Sheet
        </button>
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Sheet Detail Panel">
          <p>This is a right-side sheet panel for detail/edit views.</p>
          <p>Used by onboarding booking and agent detail views.</p>
        </Sheet>
      </section>

      <section style={{ marginBottom: "var(--space-8)" }}>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          Sidebar + NavItem
        </h2>
        <p style={{ marginBottom: "var(--space-4)" }}>
          The console rail in both states. One brand lockup, one section label, tight spacing.
        </p>
        <div style={{ display: "flex", gap: "var(--space-6)", alignItems: "flex-start", flexWrap: "wrap" }}>
          {([false, true] as const).map((collapsed) => (
            <div key={String(collapsed)} className="ui-preview-rail">
              <Sidebar
                collapsed={collapsed}
                agencyLabel={collapsed ? "Admin Console" : "Admin Console"}
                brand={
                  <Link href="#" className="sidebar-brand">
                    <img src="/images/coveragecallsfinal.png" alt="Coverage Calls" className="sidebar-logo-full" />
                    <img src="/images/coveragefavicon.png" alt="Coverage Calls" className="sidebar-logo-mark" />
                  </Link>
                }
                operator={
                  <button className="operator-trigger">
                    <span className="avatar">AD</span>
                    <div>
                      <strong>Admin</strong>
                      <small>admin@coveragecalls.com</small>
                    </div>
                    <span className="online-dot" />
                    <span className="chevron">▾</span>
                  </button>
                }
              >
                <div className="sidebar-group">
                  <NavItem href="#" label="Overview" icon="01" active />
                  <NavItem href="#" label="Calls" icon="06" />
                </div>
                <div className="sidebar-group">
                  <span className="nav-section-label">Payments</span>
                  <NavItem href="#" label="Payments" icon="07c" />
                  <NavItem href="#" label="Credits" icon="07" />
                </div>
                <div className="sidebar-group">
                  <NavItem href="#" label="Settings" icon="10" />
                </div>
              </Sidebar>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 style={{ font: "700 var(--text-xl) var(--sans)", marginBottom: "var(--space-4)", color: "var(--ink)" }}>
          ThemeToggle
        </h2>
        <p>Toggle in header switches between dark and light theme. Persists to localStorage.</p>
        <ThemeToggle />
      </section>
    </div>
  );
}
