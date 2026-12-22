"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="btn btn-ghost btn-sm rounded-full gap-1.5 -ml-2 px-3 md:hidden"
    >
      <ArrowLeft className="w-4 h-4" />
      <span>{label}</span>
    </Link>
  );
}