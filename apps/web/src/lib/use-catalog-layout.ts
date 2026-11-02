import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { catalogLayout } from './catalog-layout.js';

export function useCatalogLayout() {
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ columns: 0, pageSize: 0, page: 1 });
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const update = () => {
      const next = catalogLayout(element.getBoundingClientRect().width, window.innerWidth <= 600);
      setLayout((current) => {
        if (current.columns === next.columns) return current;
        const firstItem = (current.page - 1) * current.pageSize;
        return { ...next, page: Math.floor(firstItem / next.pageSize) + 1 };
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  const setPage = useCallback((value: SetStateAction<number>) => {
    setLayout((current) => ({
      ...current,
      page: Math.max(1, typeof value === 'function' ? value(current.page) : value),
    }));
  }, []);
  return { root, ...layout, setPage };
}
