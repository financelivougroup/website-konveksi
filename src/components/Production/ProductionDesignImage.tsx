import { useEffect, useState, type ReactNode } from 'react';
import { SamplingDesignImage } from '@/components/Sampling/SamplingDesignImage';
import type { Design } from '@/lib/designRegister';
import { registeredDesign } from '@/lib/samplingDesign';
import { listDesigns } from '@/services/designRegister';

export type ProductionDesign = { clientId: string; sampleCode: string };

// Cards mounted together share the Register read, not a persistent catalog cache.
let pending: Promise<Design[]> | undefined;
export function ProductionDesignImage({ sample, alt, className, children }: {
  sample?: ProductionDesign; alt: string; className: string; children?: ReactNode;
}) {
  const [rows, setRows] = useState<Design[]>([]);
  const clientId = sample?.clientId;
  const sampleCode = sample?.sampleCode;
  useEffect(() => {
    if (!clientId || !sampleCode) return;
    let active = true;
    pending ??= listDesigns().finally(() => { pending = undefined; });
    void pending.then(data => { if (active) setRows(data); }, () => { if (active) setRows([]); });
    return () => { active = false; };
  }, [clientId, sampleCode]);
  return <SamplingDesignImage design={sample && registeredDesign(rows, sample)} alt={alt} className={className}>
    {children}
  </SamplingDesignImage>;
}
