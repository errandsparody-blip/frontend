"use client";

/**
 * /storefront/earnings — standalone vendor earnings page (client Dec-2: "earnings
 * may need its own section on the left"). Reuses the shared earnings panel that
 * also appears on the storefront hub, with the full net-of-fee breakdown, date
 * filter and rows.
 */
import type { JSX } from "react";

import { StorefrontEarningsPanel } from "@/components/portal/storefront-earnings-panel";
import { PageHeader } from "@/components/ui/page-header";

export default function StorefrontEarningsPage(): JSX.Element {
  return (
    <div>
      <PageHeader
        title="Earnings"
        description="Your storefront payouts — net of the Flutterwave processing fee. USA Errands charges no platform fee."
      />
      <StorefrontEarningsPanel />
    </div>
  );
}
