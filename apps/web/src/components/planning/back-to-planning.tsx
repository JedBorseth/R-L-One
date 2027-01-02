import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function BackToPlanning() {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 h-7" asChild>
      <Link to="/planning">
        <ArrowLeftIcon />
        Planning
      </Link>
    </Button>
  );
}
