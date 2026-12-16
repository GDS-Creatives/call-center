"use client";

import * as React from "react";

export interface FormFieldProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function FormField({ label, hint, error, required, children, className }: FormFieldProps) {
  return (
    <div
      className={["form-field", className].filter(Boolean).join(" ")}
    >
      <label className="form-field-label">
        {label}
        {required && <span className="form-field-required">*</span>}
      </label>
      <div className="form-field-control">{children}</div>
      {hint && <p className="form-field-hint">{hint}</p>}
      {error && <p className="form-field-error">{error}</p>}
    </div>
  );
}
