import Link from "next/link";
import { Compass } from "lucide-react";
import { EmptyState } from "./components/ui";

export default function NotFound() {
  return (
    <div className="page">
      <div className="card" style={{ marginTop: 40 }}>
        <EmptyState
          icon={Compass}
          title="Nothing here"
          action={
            <Link href="/" className="btn primary">
              Back to the pipeline
            </Link>
          }
        >
          This page doesn't exist, or the opportunity or job it points to was removed. Press / to search.
        </EmptyState>
      </div>
    </div>
  );
}
