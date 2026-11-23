'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { PublicShell } from '@/components/PublicShell';
import { SearchBar } from '@/components/SearchBar';
import { WorkCard } from '@/components/WorkCard';
import { useApp } from '@/context/AppContext';
import { BackendWork, fetchWorks, toWorkItem } from '@/lib/backend';
import { WorkItem } from '@/lib/mock-data';
import { useSearchHref } from '@/lib/useSearchHref';
import { ArrowRight } from 'lucide-react';

interface HomeClientProps {
  // The latest works, fetched by the server page (null if that failed).
  initialWorks: BackendWork[] | null;
}

export function HomeClient({ initialWorks }: HomeClientProps) {
  const { lang, ingestionRuns } = useApp();
  const searchHref = useSearchHref();
  const latestRun = ingestionRuns[0];

  const [recentWorks, setRecentWorks] = useState<WorkItem[]>(() => (initialWorks ?? []).map(toWorkItem));

  // Real recently-ingested works (GET /works, sorted newest-first, page 1)
  // -- this page shows a different, live slice from Mongo, not a fixed
  // mock array. Normally already rendered by the server; fetched here only
  // when the server couldn't.
  useEffect(() => {
    if (initialWorks) return;
    let cancelled = false;
    fetchWorks({ sort: 'date', page: 1, pageSize: 4 })
      .then(res => {
        if (!cancelled) setRecentWorks(res.items.map(toWorkItem));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialWorks]);

  const featuredWork = recentWorks[0];
  const restOfWorks = recentWorks.slice(1);

  return (
    <PublicShell>
      <div className="space-y-16 pb-8">
        {/* Hero Section — open, not boxed */}
        <div className="relative pt-4 pb-2 animate-fade-in-up">
          <div className="max-w-3xl space-y-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
              <span className="relative inline-flex w-2 h-2">
                <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-500 opacity-40 animate-ping" />
                <span className="relative inline-flex w-2 h-2 rounded-full bg-emerald-500" />
              </span>
              <span>
                {/* Run history is admin-only (GET /admin/ingestion/runs), so a visitor has no
                    run to show: say how the data is kept fresh instead of printing "undefined". */}
                {latestRun
                  ? lang === 'en'
                    ? `Live — last synced ${latestRun.startTime}`
                    : `อัปเดตล่าสุด ${latestRun.startTime}`
                  : lang === 'en'
                    ? 'Live — updated automatically from e-GP'
                    : 'อัปเดตอัตโนมัติจากระบบ e-GP'}
              </span>
            </div>

            <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.05] text-slate-900">
              {lang === 'en' ? (
                <>Government procurement,<br /><span className="bg-gradient-to-r from-emerald-600 to-sky-600 bg-clip-text text-transparent">made searchable.</span></>
              ) : (
                <>ค้นหาโครงการจัดซื้อจัดจ้าง<br /><span className="bg-gradient-to-r from-emerald-600 to-sky-600 bg-clip-text text-transparent">จากหน่วยงานภาครัฐ</span></>
              )}
            </h1>

            <p className="text-base text-slate-500 leading-relaxed max-w-xl">
              {lang === 'en'
                ? 'Typo-tolerant, Thai-aware search across every connected government site, with automatic tagging and instant alerts when new work matches your interests.'
                : 'ค้นหาอัจฉริยะรองรับภาษาไทย ครอบคลุมทุกหน่วยงานภาครัฐที่เชื่อมต่อ พร้อมแท็กอัตโนมัติและแจ้งเตือนทันทีเมื่อมีประกาศใหม่ตรงกับความสนใจของคุณ'}
            </p>
          </div>

          <div className="pt-6 max-w-5xl">
            <SearchBar size="large" autoFocus />
          </div>

          <div className="pt-4 flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
            <span className="text-slate-400 mr-1">{lang === 'en' ? 'Try:' : 'ลองค้นหา:'}</span>
            <Link href="/search?status=BIDDING" className="text-slate-600 hover:text-emerald-700 underline decoration-slate-300 hover:decoration-emerald-400 underline-offset-4 transition-colors">
              {lang === 'en' ? 'Open for bidding' : 'อยู่ระหว่างเสนอราคา'}
            </Link>
            <span className="text-slate-300">·</span>
            <Link href="/search?status=DRAFT_TOR" className="text-slate-600 hover:text-emerald-700 underline decoration-slate-300 hover:decoration-emerald-400 underline-offset-4 transition-colors">
              {lang === 'en' ? 'Draft TOR' : 'ร่าง TOR'}
            </Link>
            <span className="text-slate-300">·</span>
            <Link href="/search?status=AWARDED" className="text-slate-600 hover:text-emerald-700 underline decoration-slate-300 hover:decoration-emerald-400 underline-offset-4 transition-colors">
              {lang === 'en' ? 'Awarded' : 'ประกาศผู้ชนะ'}
            </Link>
          </div>
        </div>

        {/* Recently Ingested / Updated Works — featured + grid, no outer box */}
        <div className="space-y-6">
          <div className="flex items-end justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">
                {lang === 'en' ? 'Recently posted' : 'รายการประกาศล่าสุด'}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {lang === 'en' ? 'Fresh procurement notices, automatically classified' : 'โครงการจัดซื้อจัดจ้างนำเข้าล่าสุด จัดหมวดหมู่อัตโนมัติ'}
              </p>
            </div>

            <Link
              href={searchHref}
              className="shrink-0 inline-flex items-center gap-1 text-sm font-bold text-emerald-600 hover:text-emerald-700"
            >
              <span>{lang === 'en' ? 'View all' : 'ดูทั้งหมด'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {featuredWork && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <WorkCard work={featuredWork} layout="row" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
                {restOfWorks.slice(0, 2).map(work => (
                  <WorkCard key={work.id} work={work} layout="grid" />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </PublicShell>
  );
}
