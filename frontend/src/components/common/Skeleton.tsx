import React from "react";
import clsx from "clsx";

export const Skeleton: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className,
  style,
}) => <div className={clsx("skeleton", className)} style={style} aria-hidden="true" />;

export const SkeletonCard: React.FC = () => (
  <div className="w-full min-w-0">
    <Skeleton className="aspect-square w-full rounded-xl" />
    <Skeleton className="h-3.5 w-3/4 mt-2.5" />
    <Skeleton className="h-3 w-1/2 mt-1.5" />
  </div>
);

export const SkeletonTrackRow: React.FC = () => (
  <div className="flex items-center gap-3 px-2 py-2">
    <Skeleton className="w-11 h-11 rounded-lg shrink-0" />
    <div className="flex-1 min-w-0">
      <Skeleton className="h-3.5 w-2/3" />
      <Skeleton className="h-3 w-1/3 mt-2" />
    </div>
  </div>
);
