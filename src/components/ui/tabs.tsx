"use client";

import * as React from "react";

export interface TabsProps {
  value: string;
  onValueChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
}

export interface TabTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

export interface TabContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

const TabsContext = React.createContext<{
  value: string;
  onValueChange: (value: string) => void;
} | null>(null);

export function Tabs({ value, onValueChange, children, className }: TabsProps) {
  return (
    <TabsContext.Provider value={{ value, onValueChange }}>
      <div
        className={["tabs", className].filter(Boolean).join(" ")}
        role="tablist"
      >
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export function TabTrigger({ value, className, disabled, ...props }: TabTriggerProps) {
  const context = React.useContext(TabsContext);
  const isActive = context?.value === value;
  const handleClick = () => {
    if (disabled) return;
    context?.onValueChange(value);
  };
  return (
    <button
      data-tab-trigger
      data-active={isActive}
      data-disabled={disabled || undefined}
      onClick={handleClick}
      disabled={disabled}
      className={["tab-trigger", isActive ? "tab-trigger--active" : "", className].filter(Boolean).join(" ")}
      role="tab"
      aria-selected={isActive}
      {...props}
    />
  );
}

export function TabContent({ value, className, ...props }: TabContentProps) {
  const context = React.useContext(TabsContext);
  const isActive = context?.value === value;
  if (!isActive) return null;
  return (
    <div
      data-tab-content
      className={["tab-content", className].filter(Boolean).join(" ")}
      role="tabpanel"
      {...props}
    />
  );
}
