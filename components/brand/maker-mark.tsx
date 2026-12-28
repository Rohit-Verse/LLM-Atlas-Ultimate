import { MAKER_MARKS } from "@/lib/brand/makers";
import { cn } from "@/lib/utils";

/** The mark of whoever makes a model. Its name stands beside it, so this says nothing itself. */
export function MakerMark({ maker, size = 20, className }: { maker: string; size?: number; className?: string }) {
  const mark = MAKER_MARKS[maker];
  if (!mark)
    return (
      <span aria-hidden style={{ width: size, height: size, fontSize: size * 0.56 }} className={cn("grid shrink-0 place-items-center rounded-[28%] bg-surface-3 font-semibold leading-none text-soft", className)}>
        {maker[0]}
      </span>
    );
  const src = `/makers/${mark.file}.svg`;
  if (mark.colour)
    // eslint-disable-next-line @next/next/no-img-element -- a small drawing, already as small as it gets
    return <img src={src} alt="" aria-hidden width={size} height={size} loading="lazy" decoding="async" className={cn("block shrink-0", className)} />;
  return <span aria-hidden style={{ width: size, height: size, maskImage: `url(${src})`, WebkitMaskImage: `url(${src})` }} className={cn("block shrink-0 bg-current [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]", className)} />;
}
