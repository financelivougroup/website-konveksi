import { useCallback, useEffect, useState } from 'react';

import type { DesignLink } from '@/lib/designLinks';
import * as designLinkSvc from '@/services/designLinks';

/** Sambungan nama hanya memperkaya tampilan; kegagalan memuatnya tidak menahan halaman. */
export function useDesignLinks() {
  const [links, setLinks] = useState<DesignLink[]>([]);
  const reload = useCallback(async () => {
    try { setLinks(await designLinkSvc.list()); } catch { /* daftar terakhir tetap dipakai */ }
  }, []);
  useEffect(() => { void Promise.resolve().then(reload); }, [reload]);
  return { links, reload };
}
