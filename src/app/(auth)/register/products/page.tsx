"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { US_STATES } from "@/lib/us-states";
import { showToast } from "@/lib/use-toast";
import { trackMetaBrowserEvent } from "@/lib/meta-pixel-client";
import {
  clearPendingSignupEmail,
  ensureAgentProfile,
  readPendingSignupEmail,
  validateSignupProducts,
  writePendingSignupPreferences,
} from "@/server/services/agent-onboarding";

interface ProductOption {
  id: string;
  name: string;
  slug: string;
}

export default function RegisterProductsPage() {
  const router = useRouter();
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [selectedStates, setSelectedStates] = useState<string[]>([]);
  const [stateQuery, setStateQuery] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Products are never hardcoded — they come from the API.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        let res = await fetch("/api/v1/skills", { headers: { Accept: "application/json" } });
        if (res.status === 401 || res.status === 403) {
          // Step 2 runs before the account is verified: read the very same
          // catalogue from the public signup endpoint.
          res = await fetch("/api/v1/signup/preferences", { headers: { Accept: "application/json" } });
        }
        if (!res.ok) throw new Error(`skills ${res.status}`);
        const body = (await res.json()) as { data?: unknown };
        const rows = Array.isArray(body?.data) ? (body.data as ProductOption[]) : [];
        const usable = rows.filter(
          (row) => typeof row?.name === "string" && row.name.trim() !== "",
        );
        if (cancelled) return;
        setProducts(usable);
        setLoadError(
          usable.length === 0
            ? "No products are available right now. Please try again later."
            : "",
        );
      } catch {
        if (!cancelled) {
          setLoadError("We couldn't load the product list. Check your connection and try again.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleStates = useMemo(() => {
    const query = stateQuery.trim().toLowerCase();
    if (!query) return US_STATES;
    return US_STATES.filter(
      (state) =>
        state.code.toLowerCase().includes(query) ||
        state.name.toLowerCase().includes(query),
    );
  }, [stateQuery]);

  function toggleProduct(name: string) {
    setError("");
    setSelectedProducts((current) =>
      current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
    );
  }

  function toggleState(code: string) {
    setSelectedStates((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const check = validateSignupProducts(selectedProducts);
    if (!check.ok) {
      // Inline error, no network call.
      setError(check.message ?? "Select at least one product you sell.");
      return;
    }
    setSubmitting(true);
    // Product NAMES (agents.skills stores names, not slugs) + state codes.
    writePendingSignupPreferences({
      products: selectedProducts,
      states: selectedStates,
      email: readPendingSignupEmail(),
    });
    try {
      // A session may already exist (email verification disabled) — push the
      // selection now. Otherwise the local copy is applied after sign-in.
      const result = await ensureAgentProfile({ endpoint: "/api/v1/signup/preferences" });
      if (result?.agentId) {
        trackMetaBrowserEvent(
          "CompleteRegistration",
          `complete_registration:${result.agentId}`,
          { content_name: "Agent signup" },
        );
      }
    } catch {
      /* the local copy is kept — the dashboard retries after sign-in */
    }
    clearPendingSignupEmail();
    setSubmitting(false);
    showToast("Products saved", "success");
    router.push("/verify");
  }

  return (
    <>
      <div className="auth-card__head">
        <p className="auth-card__eyebrow">Create account — 02</p>
        <h1 className="auth-card__title">Your products</h1>
        <p className="auth-card__subtitle">
          Tell us which products you sell so calls route to you. Licensed states are optional.
        </p>
      </div>

      {loading && (
        <p className="auth-hint auth-centered" role="status">
          Loading products…
        </p>
      )}

      {!loading && loadError && (
        <div className="auth-error" role="alert">
          {loadError}
        </div>
      )}

      {!loading && !loadError && (
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="auth-error" role="alert" aria-live="polite">
              {error}
            </div>
          )}

          <fieldset className="auth-fieldset">
            <legend className="auth-legend">
              Products you sell <span className="text-muted">(required)</span>
            </legend>
            <div className="auth-product-grid">
              {products.map((product) => (
                <label className="auth-product" key={product.id || product.slug || product.name}>
                  <input
                    type="checkbox"
                    name="products"
                    value={product.name}
                    checked={selectedProducts.includes(product.name)}
                    onChange={() => toggleProduct(product.name)}
                  />
                  <span>{product.name}</span>
                </label>
              ))}
            </div>
            <p className="auth-hint">Pick every vertical you can close.</p>
          </fieldset>

          <fieldset className="auth-fieldset">
            <legend className="auth-legend">
              Licensed states <span className="text-muted">(optional)</span>
            </legend>
            <label className="auth-label" htmlFor="state-filter">
              Search states
            </label>
            <input
              id="state-filter"
              name="state-filter"
              className="input"
              type="search"
              placeholder="Search by name or code…"
              value={stateQuery}
              onChange={(event) => setStateQuery(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <div className="auth-states" role="group" aria-label="Licensed states">
              {visibleStates.map((state) => (
                <label className="auth-product" key={state.code}>
                  <input
                    type="checkbox"
                    name="states"
                    value={state.code}
                    checked={selectedStates.includes(state.code)}
                    onChange={() => toggleState(state.code)}
                  />
                  <span>
                    {state.name} ({state.code})
                  </span>
                </label>
              ))}
            </div>
            <p className="auth-hint">
              {selectedStates.length === 0
                ? "No states selected — you can still receive calls."
                : `${selectedStates.length} selected`}
            </p>
          </fieldset>

          <button className="btn btn-primary" type="submit" disabled={submitting} aria-busy={submitting}>
            {submitting ? (
              <>
                <span className="spinner" aria-hidden="true" />
                <span>Saving…</span>
              </>
            ) : (
              "Continue"
            )}
          </button>

          <p className="auth-hint auth-centered">Step 2 of 2 · You will verify your email next.</p>
        </form>
      )}

      <div className="auth-footer">
        <Link href="/register">Back to account details</Link>
      </div>
    </>
  );
}
