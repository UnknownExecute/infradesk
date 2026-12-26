import { useEffect, useState } from 'react';

export function useTheme() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem('infradesk.theme');
      if (saved) return saved === 'dark';
    } catch {
      /* ohne Speicher gilt die Systemeinstellung */
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);
  const toggle = () => {
    setDark(!dark);
    try {
      localStorage.setItem('infradesk.theme', dark ? 'light' : 'dark');
    } catch {
      /* nicht gespeichert */
    }
  };
  return { dark, toggle };
}

export type Theme = ReturnType<typeof useTheme>;
