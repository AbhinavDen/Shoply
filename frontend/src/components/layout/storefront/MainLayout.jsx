import { Suspense, useEffect, useRef, useState } from "react";
import { Outlet } from "react-router-dom";
import { Header } from "./Header";

export function MainLayout({ loadingFallback }) {
  const headerRef = useRef(null);
  const [headerHeight, setHeaderHeight] = useState(224);
  useEffect(() => {
    const header = headerRef.current;
    if (!header || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setHeaderHeight(header.getBoundingClientRect().height);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="storefront-layout" style={{ '--storefront-header-height': `${headerHeight}px` }}>
      <Header headerRef={headerRef} />

      <div id="content" tabIndex={-1}>
        <Suspense fallback={loadingFallback}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}
