"use client";

import { useId } from "react";
import { usePathname } from "next/navigation";
import { appHref } from "../lib/demo-mode";
import { LanguageSwitcher, useLanguage } from "./language-provider";
import { useNativeDialog } from "./use-native-dialog";
import { BrandMark } from "./ui/primitives";

export function StandaloneToolbar() {
  const pathname = usePathname();
  // Login and the privacy policy show both languages directly: people reach them before choosing a language, and the
  // iOS App and its App Store listing open the policy in a browser without the saved language cookie.
  const directLanguage = ["/login", "/login/", "/privacy", "/privacy/"].includes(pathname);
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const titleId = useId();
  const { locale } = useLanguage();
  const chinese = locale === "zh-CN";
  const title = chinese ? "界面设置" : "Interface settings";

  return (
    <div className="app-utility-bar utility-toolbar">
      <a className="workspace-brand" href={appHref("/")}>
        <BrandMark />
        Massage note
      </a>
      <div className="workspace-utilities">
        {directLanguage ? (
          <LanguageSwitcher />
        ) : (
          <button
            type="button"
            className="workspace-menu-trigger"
            aria-haspopup="dialog"
            aria-label={title}
            translate="no"
            onClick={() => dialog.current?.showModal()}
          >
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="M3 5h14M3 10h14M3 15h14" />
            </svg>
          </button>
        )}
      </div>
      {!directLanguage && (
        <dialog
          ref={dialogRef}
          className="workspace-menu"
          aria-labelledby={titleId}
          onCancel={(event) => {
            event.preventDefault();
            closeDialog();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <div className="workspace-menu-body">
            <header className="modal-heading">
              <h2 id={titleId} translate="no">
                {title}
              </h2>
              <button className="close-button" type="button" translate="no" onClick={closeDialog}>
                {chinese ? "关闭" : "Close"}
              </button>
            </header>
            <LanguageSwitcher />
          </div>
        </dialog>
      )}
    </div>
  );
}
