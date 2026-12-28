"use client";

import { CustomerGenderSwitch, CustomerTypeSwitch } from "./customer-type-switch";

import { NumericInput } from "./numeric-input";

import { useAutoDismissState } from "./use-auto-dismiss-state";
import { useWorkRecordFeedback } from "./work-record-feedback";
import { GiftCardIdentityField } from "./gift-card-identity-field";

import {
  calculateDiscountAmount,
  calculateWorkRecordAutomaticDiscounts,
  parseDiscountInput,
} from "@massage-note/domain";
import { createPortal } from "react-dom";
import { WorkTimeInput } from "./work-time-input";
import {
  automaticRecordEnd,
  sameDayRecordTimeAfterDuration,
  recordTimeError,
} from "../lib/record-time";
import { browserStorage } from "../lib/browser-storage";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { allowsMotion, useOverlayExitRef } from "./ui/interaction-motion";
import { ApiError, apiRequest, errorMessage } from "../lib/api";
import { cents, draftCents, formatUsd, formatUsdPrecise } from "../lib/money";
import { closedRecordBusinessDate, reopenRecordBusinessDay } from "../lib/record-closing";
import { shouldConfirmPaymentOnSave } from "../lib/record-payment";
import {
  absorbWorkRecordDialog,
  beginWorkRecordSaveMotion,
  cancelWorkRecordSaveMotion,
  preloadWorkRecordSaveMotion,
} from "../lib/work-record-save-motion";
import {
  beginWorkRecordDeleteMotion,
  preloadWorkRecordDeleteMotion,
} from "../lib/work-record-delete-motion";
import type { PreparedRecordSave } from "../lib/work-record-saves";
import { defaultServicePriceOption } from "../lib/service-price-option";
import { localDateTimeValue, zonedLocalToIso } from "../lib/time";
import type { CatalogResponse, StoreDetails, StoreMember, WorkRecord } from "../lib/types";

import {
  buildRecordUpdate,
  type AddonDraft,
  type DiscountDraft,
  dollars,
  serviceDurationValue,
  addonDurationValue,
  addonFromItem,
  discountFromItem,
} from "../lib/record-editor-draft";

// Selection changes no draft values: focusing without typing preserves saved content.
function selectEditorInput(event: { target: EventTarget }) {
  const target = event.target;
  if (
    target instanceof HTMLInputElement &&
    ["text", "number", "search", "tel", "url", "email"].includes(target.type)
  ) {
    target.select();
  }
}

export type RecordEditorSection = "addons" | "discounts" | "payment";

interface RecordEditorProps {
  storeId: string;
  timezone: string;
  businessDate: string;
  autoDiscountSettings: Pick<
    StoreDetails,
    | "mondayThursdayAutoDiscountEnabled"
    | "mondayThursdayAutoDiscountThresholdCents"
    | "mondayThursdayAutoDiscountAmountCents"
  >;
  excludeHighlightedFromDispatch?: boolean | undefined;
  record: WorkRecord;
  isNew?: boolean;
  centered?: boolean;
  initialSection?: RecordEditorSection | undefined;
  initialServiceItemId?: string | undefined;
  catalog: CatalogResponse;
  members: StoreMember[];
  canManage: boolean;
  isClosed: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDeleted?: () => void;
  onChanged: () => Promise<void>;
  /** Reload after reopening a closed business day, which changes more than the board. Defaults to onChanged. */
  onDayReopened?: (() => Promise<void>) | undefined;
  onSubmitSave?: ((submission: PreparedRecordSave) => boolean) | undefined;
  initialDraft?: Record<string, unknown> | undefined;
  initialSaveError?: string | undefined;
  initialClosedBusinessDate?: string | null | undefined;
  sessionId?: string | undefined;
}

export function RecordEditor({
  storeId,
  timezone,
  businessDate,
  autoDiscountSettings,
  excludeHighlightedFromDispatch = false,
  record,
  isNew = false,
  centered = false,
  initialSection,
  initialServiceItemId,
  catalog,
  members,
  canManage,
  isClosed,
  onClose,
  onSaved,
  onDeleted,
  onChanged,
  onDayReopened,
  onSubmitSave,
  initialDraft,
  initialSaveError,
  initialClosedBusinessDate,
  sessionId,
}: RecordEditorProps) {
  const { showSaved, showDeleted } = useWorkRecordFeedback();
  const actionInFlight = useRef(false);
  const editorElement = useRef<HTMLElement>(null);
  const editorHeading = useRef<HTMLElement>(null);
  const editorPanelRef = useOverlayExitRef(editorElement, true, 16, 0);
  useEffect(() => {
    preloadWorkRecordSaveMotion();
  }, []);
  useEffect(() => {
    if (!isNew) preloadWorkRecordDeleteMotion();
  }, [isNew]);
  useEffect(() => {
    const dialog = editorElement.current;
    return () => cancelWorkRecordSaveMotion(dialog);
  }, []);
  const [blockedBusinessDate, setBlockedBusinessDate] = useState<string | null>(
    initialClosedBusinessDate ?? null,
  );
  const closedBusinessDate =
    blockedBusinessDate ?? (isClosed ? record.businessDate.slice(0, 10) : null);
  const dayClosed = closedBusinessDate !== null;
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  useEffect(() => {
    setDeleteConfirming(false);
  }, [record.id, dayClosed]);
  const [recordVersion, setRecordVersion] = useState(record.version);
  const service = record.serviceSnapshot;
  const initialItem = isNew
    ? catalog.serviceItems.find(
        (item) => item.id === initialServiceItemId && item.isEnabled && !item.deletedAt,
      )
    : undefined;
  const initialOption = initialItem
    ? defaultServicePriceOption(initialItem.priceOptions)
    : undefined;
  const [savedPriceChoice] = useState(() => {
    if (!service?.sourceServiceItemId) return "";
    const options =
      catalog.serviceItems.find(
        (item) => item.id === service.sourceServiceItemId && item.isEnabled && !item.deletedAt,
      )?.priceOptions ?? [];
    const current = options.find((option) => option.id === service.sourceServicePriceOptionId);
    if (current) return current.id;
    const legacy = options.filter((option) => option.durationMinutes === service.durationMinutes);
    return !service.sourceServicePriceOptionId &&
      legacy.length === 1 &&
      legacy[0]!.priceCents === service.amountCents
      ? legacy[0]!.id
      : "__saved__";
  });
  const [priceChoice, setPriceChoice] = useState(initialOption?.id ?? savedPriceChoice);
  const initialServiceDuration =
    service?.durationMinutes ?? initialOption?.durationMinutes ?? record.actualDurationMinutes;
  const initialStart = localDateTimeValue(record.startAt, timezone);
  const initialEnd = initialOption
    ? sameDayRecordTimeAfterDuration(initialStart, initialOption.durationMinutes, timezone)
    : record.endAt
      ? localDateTimeValue(record.endAt, timezone)
      : "";
  const initialAddons = useMemo<AddonDraft[]>(
    () =>
      record.addonSnapshots.map((item) => ({
        key: item.id,
        sourceItemId: item.sourceAddonItemId ?? "__custom__",
        name: item.name,
        shortName: item.shortName,
        amount: dollars(item.amountCents),
        durationMinutes: item.durationMinutes?.toString() ?? "",
        commissionPercent: "",
      })),
    [record.addonSnapshots],
  );
  const initialDiscounts = useMemo<DiscountDraft[]>(
    () =>
      record.discountSnapshots
        .filter((item) => !item.isAutomatic)
        .map((item) => ({
          key: item.id,
          sourceItemId: item.sourceDiscountItemId ?? "__custom__",
          name: item.name,
          amount: item.rateBps == null ? dollars(item.amountCents) : `${item.rateBps / 100}%`,
        })),
    [record.discountSnapshots],
  );
  const [employeeId, setEmployeeId] = useState(record.employeeMembershipId);
  const [startTimeValid, setStartTimeValid] = useState(true);
  const [startAt, setStartAt] = useState(initialStart);
  const [endAt, setEndAt] = useState(() =>
    automaticRecordEnd(
      initialStart,
      initialEnd,
      (initialServiceDuration ?? 0) +
        initialAddons.reduce((sum, item) => sum + addonDurationValue(item), 0),
      timezone,
    ),
  );
  const [serviceChoice, setServiceChoice] = useState(
    service
      ? (service.sourceServiceItemId ?? "__custom__")
      : initialOption
        ? initialItem!.id
        : "__unassigned__",
  );
  const [serviceName, setServiceName] = useState(service?.name ?? initialItem?.fullName ?? "");
  const [serviceShortName, setServiceShortName] = useState(
    service?.shortName ?? initialItem?.shortName ?? "",
  );
  const [serviceDuration, setServiceDuration] = useState(initialServiceDuration?.toString() ?? "");
  const lastValidServiceDuration = useRef(initialServiceDuration ?? 0);
  const [serviceAmount, setServiceAmount] = useState(
    dollars(service?.amountCents ?? initialOption?.priceCents ?? null),
  );
  const [serviceCommission, setServiceCommission] = useState(
    service ? (service.commissionBps / 100).toFixed(2) : "",
  );
  const [addons, setAddons] = useState(initialAddons);
  const [discounts, setDiscounts] = useState(initialDiscounts);
  const [automaticDiscountSuppressed, setAutomaticDiscountSuppressed] = useState(
    record.automaticDiscountSuppressed,
  );
  const [isHighlighted, setIsHighlighted] = useState(record.isHighlighted);
  const [dispatchExclusionOverride, setDispatchExclusionOverride] = useState<boolean | null>(null);
  const isDispatchExcluded =
    dispatchExclusionOverride ??
    (record.isDispatchExcluded ||
      (excludeHighlightedFromDispatch && isHighlighted && (isNew || !record.isHighlighted)));
  const [cashService, setCashService] = useState(dollars(record.cashServiceCents));
  const [cardService, setCardService] = useState(dollars(record.cardServiceCents));
  const [usesGiftCard, setUsesGiftCard] = useState(
    Boolean(record.giftCardSerialNumber) ||
      (record.giftCardServiceCents ?? 0) > 0 ||
      (record.giftCardTipCents ?? 0) > 0,
  );
  const [giftCardSerialNumber, setGiftCardSerialNumber] = useState(
    record.giftCardSerialNumber ?? "",
  );
  const [giftCardService, setGiftCardService] = useState(dollars(record.giftCardServiceCents));
  const [cashTip, setCashTip] = useState(dollars(record.cashTipCents));
  const [cardTip, setCardTip] = useState(dollars(record.cardTipCents));
  const [giftCardTip, setGiftCardTip] = useState(dollars(record.giftCardTipCents));
  const [usesHandoff, setUsesHandoff] = useState(Boolean(record.handoffAmountCents));
  const [handoffRecipient, setHandoffRecipient] = useState(
    record.handoffRecipientMembershipId ?? "",
  );
  const [handoffAmount, setHandoffAmount] = useState(dollars(record.handoffAmountCents ?? null));
  const [customerType, setCustomerType] = useState(record.customerType ?? null);
  const [customerGender, setCustomerGender] = useState(record.customerGender ?? null);
  const [note, setNote] = useState(record.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  useEffect(() => {
    if (initialSaveError) setError(initialSaveError);
  }, [initialSaveError, setError]);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftDirty, setDraftDirty] = useState(false);
  const [newSessionId] = useState(() => sessionId ?? crypto.randomUUID());
  const draftKey = `massage_note_record_draft_${isNew ? newSessionId : record.id}`;
  function captureDraft(): Record<string, unknown> {
    return {
      storeId,
      savedAt: Date.now(),
      recordVersion,
      employeeId,
      startAt,
      endAt,
      serviceChoice,
      serviceName,
      serviceShortName,
      serviceDuration,
      priceChoice,
      savedPriceChoice,
      serviceAmount,
      serviceCommission,
      addons,
      discounts,
      automaticDiscountSuppressed,
      isHighlighted,
      dispatchExclusionOverride,
      cashService,
      cardService,
      usesGiftCard,
      giftCardSerialNumber,
      giftCardService,
      cashTip,
      cardTip,
      giftCardTip,
      usesHandoff,
      handoffRecipient,
      handoffAmount,
      customerType,
      customerGender,
      note,
    };
  }
  function submitInBackground(path: string, method: "POST" | "PATCH", body: unknown) {
    if (!onSubmitSave) return false;
    if (
      !onSubmitSave({
        path,
        method,
        body,
        fields: captureDraft(),
        dialog: editorElement.current,
        employeeId,
        draftKey,
      })
    ) {
      throw new Error("这条记工正在保存，请稍候再试");
    }
    editorElement.current?.setAttribute("data-motion-skip-exit", "");
    return true;
  }

  useLayoutEffect(() => {
    if (isNew && !initialDraft) {
      setDraftLoaded(true);
      return;
    }
    try {
      const raw = initialDraft ? JSON.stringify(initialDraft) : browserStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw) as Record<string, unknown>;
        const savedAt = typeof draft.savedAt === "number" ? draft.savedAt : 0;
        if (
          draft.recordVersion === record.version &&
          Date.now() - savedAt <= 7 * 24 * 60 * 60_000
        ) {
          if (typeof draft.employeeId === "string") setEmployeeId(draft.employeeId);
          if (typeof draft.startAt === "string") {
            setStartAt(draft.startAt);
          }
          setEndAt(
            automaticRecordEnd(
              typeof draft.startAt === "string" ? draft.startAt : initialStart,
              typeof draft.endAt === "string" ? draft.endAt : initialEnd,
              ((typeof draft.serviceDuration === "string"
                ? serviceDurationValue(draft.serviceDuration)
                : null) ??
                initialServiceDuration ??
                0) +
                (Array.isArray(draft.addons)
                  ? (draft.addons as AddonDraft[])
                  : initialAddons
                ).reduce((sum, item) => sum + addonDurationValue(item), 0),
              timezone,
            ),
          );
          if (typeof draft.serviceChoice === "string") setServiceChoice(draft.serviceChoice);
          if (typeof draft.serviceName === "string") setServiceName(draft.serviceName);
          if (typeof draft.serviceShortName === "string")
            setServiceShortName(draft.serviceShortName);
          if (typeof draft.serviceDuration === "string") {
            setServiceDuration(draft.serviceDuration);
            const restoredDuration = serviceDurationValue(draft.serviceDuration);
            if (restoredDuration !== null) {
              lastValidServiceDuration.current = restoredDuration;
            }
          }
          if (typeof draft.priceChoice === "string") {
            setPriceChoice(
              draft.priceChoice === draft.savedPriceChoice &&
                draft.serviceChoice === service?.sourceServiceItemId
                ? savedPriceChoice
                : draft.priceChoice,
            );
          } else if (
            typeof draft.serviceChoice === "string" &&
            typeof draft.serviceDuration === "string" &&
            (draft.serviceChoice !== service?.sourceServiceItemId ||
              Number(draft.serviceDuration) !== service.durationMinutes)
          ) {
            const options =
              catalog.serviceItems
                .find((item) => item.id === draft.serviceChoice)
                ?.priceOptions.filter(
                  (option) => option.durationMinutes === Number(draft.serviceDuration),
                ) ?? [];
            setPriceChoice(options.length === 1 ? options[0]!.id : "");
          }
          if (typeof draft.serviceAmount === "string") setServiceAmount(draft.serviceAmount);
          if (typeof draft.serviceCommission === "string")
            setServiceCommission(draft.serviceCommission);
          if (Array.isArray(draft.addons)) setAddons(draft.addons as AddonDraft[]);
          if (Array.isArray(draft.discounts)) setDiscounts(draft.discounts as DiscountDraft[]);
          if (typeof draft.automaticDiscountSuppressed === "boolean") {
            setAutomaticDiscountSuppressed(draft.automaticDiscountSuppressed);
          }
          // Older drafts only stored the checkbox value, so infer a manual change from the original record.
          const legacyExclusion =
            typeof draft.isDispatchExcluded === "boolean" &&
            draft.isDispatchExcluded !== record.isDispatchExcluded
              ? draft.isDispatchExcluded
              : null;
          setDispatchExclusionOverride(
            typeof draft.dispatchExclusionOverride === "boolean"
              ? draft.dispatchExclusionOverride
              : legacyExclusion,
          );
          if (typeof draft.isHighlighted === "boolean") {
            setIsHighlighted(draft.isHighlighted);
          }
          if (typeof draft.cashService === "string") setCashService(draft.cashService);
          if (typeof draft.cardService === "string") setCardService(draft.cardService);
          if (typeof draft.usesGiftCard === "boolean") setUsesGiftCard(draft.usesGiftCard);
          if (typeof draft.giftCardSerialNumber === "string")
            setGiftCardSerialNumber(draft.giftCardSerialNumber);
          if (typeof draft.giftCardService === "string") setGiftCardService(draft.giftCardService);
          if (typeof draft.cashTip === "string") setCashTip(draft.cashTip);
          if (typeof draft.cardTip === "string") setCardTip(draft.cardTip);
          if (typeof draft.giftCardTip === "string") setGiftCardTip(draft.giftCardTip);
          if (typeof draft.usesHandoff === "boolean") setUsesHandoff(draft.usesHandoff);
          if (typeof draft.handoffRecipient === "string")
            setHandoffRecipient(draft.handoffRecipient);
          if (typeof draft.handoffAmount === "string") setHandoffAmount(draft.handoffAmount);
          if (
            draft.customerType === null ||
            draft.customerType === "NEW" ||
            draft.customerType === "RETURNING"
          )
            setCustomerType(draft.customerType);
          if (
            draft.customerGender === null ||
            draft.customerGender === "MALE" ||
            draft.customerGender === "FEMALE"
          )
            setCustomerGender(draft.customerGender);
          if (typeof draft.note === "string") setNote(draft.note);
          setDraftDirty(true);
        } else {
          browserStorage.removeItem(draftKey);
        }
      }
    } catch {
      browserStorage.removeItem(draftKey);
    } finally {
      setDraftLoaded(true);
    }
  }, [draftKey, record.version, isNew, initialDraft]);

  const waitingForDraft = Boolean(initialSection && !draftLoaded);
  const previousSection = useRef(initialSection);
  useLayoutEffect(() => {
    const editor = editorElement.current;
    if (!editor || waitingForDraft) return;
    const heading =
      initialSection && editor.querySelector<HTMLElement>(`#record-${initialSection}-title`);
    if (heading && editorHeading.current) {
      const headerBottom = editorHeading.current.getBoundingClientRect().bottom;
      const top = editor.scrollTop + heading.getBoundingClientRect().top - headerBottom - 12;
      if (
        previousSection.current !== initialSection &&
        allowsMotion() &&
        typeof editor.scrollTo === "function"
      ) {
        editor.scrollTo({ top, behavior: "smooth" });
      } else {
        editor.scrollTop = top;
      }
      const target =
        initialSection === "payment"
          ? (editor.querySelector<HTMLInputElement>("#record-card-service") ?? heading)
          : heading;
      target.focus({ preventScroll: true });
    } else {
      editor.focus({ preventScroll: true });
    }
    previousSection.current = initialSection;
  }, [record.id, initialSection, waitingForDraft]);

  useEffect(() => {
    if (isNew || !draftLoaded || !draftDirty) return;
    browserStorage.setItem(
      draftKey,
      JSON.stringify({
        storeId,
        savedAt: Date.now(),
        recordVersion: record.version,
        employeeId,
        startAt,
        endAt,
        serviceChoice,
        serviceName,
        serviceShortName,
        serviceDuration,
        priceChoice,
        savedPriceChoice,
        serviceAmount,
        serviceCommission,
        addons,
        discounts,
        automaticDiscountSuppressed,
        isHighlighted,
        dispatchExclusionOverride,
        cashService,
        cardService,
        usesGiftCard,
        giftCardSerialNumber,
        giftCardService,
        cashTip,
        cardTip,
        giftCardTip,
        usesHandoff,
        handoffRecipient,
        handoffAmount,
        customerType,
        customerGender,
        note,
      }),
    );
  }, [
    isNew,
    draftLoaded,
    draftDirty,
    draftKey,
    storeId,
    record.version,
    employeeId,
    startAt,
    endAt,
    serviceChoice,
    serviceName,
    serviceShortName,
    serviceDuration,
    priceChoice,
    savedPriceChoice,
    serviceAmount,
    serviceCommission,
    addons,
    discounts,
    automaticDiscountSuppressed,
    isHighlighted,
    dispatchExclusionOverride,
    cashService,
    cardService,
    usesGiftCard,
    giftCardSerialNumber,
    giftCardService,
    cashTip,
    cardTip,
    giftCardTip,
    usesHandoff,
    handoffRecipient,
    handoffAmount,
    customerType,
    customerGender,
    note,
  ]);

  const initialAddonSignature = JSON.stringify(initialAddons.map(({ key: _key, ...item }) => item));
  const initialDiscountSignature = JSON.stringify(
    initialDiscounts.map(({ key: _key, ...item }) => item),
  );

  function configuredDuration(nextServiceDuration = serviceDuration, nextAddons = addons) {
    return (
      (serviceDurationValue(nextServiceDuration) ?? lastValidServiceDuration.current) +
      nextAddons.reduce((sum, item) => sum + addonDurationValue(item), 0)
    );
  }

  function changeStartAt(value: string) {
    setStartAt(value);
    if (value && configuredDuration() > 0)
      setEndAt(sameDayRecordTimeAfterDuration(value, configuredDuration(), timezone));
  }

  function changeServiceDuration(value: string) {
    setServiceDuration(value);
    const nextDuration = serviceDurationValue(value);
    if (nextDuration === null) return;
    lastValidServiceDuration.current = nextDuration;
    if (startAt)
      setEndAt(sameDayRecordTimeAfterDuration(startAt, configuredDuration(value), timezone));
  }

  function chooseService(value: string) {
    setServiceChoice(value);
    setPriceChoice("");
    if (value === "__unassigned__") {
      setServiceName("");
      setServiceShortName("");
      setServiceAmount("");
      setServiceCommission("");
      return;
    }
    if (value === "__custom__") return;
    if (service?.sourceServiceItemId === value) {
      const active = catalog.serviceItems.find(
        (item) => item.id === value && item.isEnabled && !item.deletedAt,
      );
      if (!active?.priceOptions.some((option) => option.id === savedPriceChoice)) {
        restoreSavedServicePrice();
        return;
      }
    }
    const item = catalog.serviceItems.find((candidate) => candidate.id === value);
    if (!item) return;
    const option = defaultServicePriceOption(item.priceOptions, Number(serviceDuration));
    setServiceName(item.fullName);
    setServiceShortName(item.shortName);
    setPriceChoice(option?.id ?? "");
    setServiceAmount(dollars(option?.priceCents ?? null));
    if (option && option.durationMinutes !== Number(serviceDuration)) {
      changeServiceDuration(option.durationMinutes.toString());
    }
  }

  function restoreSavedServicePrice() {
    if (!service) return;
    setPriceChoice(savedPriceChoice);
    setServiceName(service.name);
    setServiceShortName(service.shortName);
    setServiceAmount(dollars(service.amountCents));
    if (service.durationMinutes !== Number(serviceDuration))
      changeServiceDuration(String(service.durationMinutes));
  }

  function chooseServicePrice(value: string) {
    if (value === historicalPriceChoice) {
      restoreSavedServicePrice();
      return;
    }
    const item = catalog.serviceItems.find((candidate) => candidate.id === serviceChoice);
    const option = item?.priceOptions.find((candidate) => candidate.id === value);
    if (!option) return;
    setPriceChoice(option.id);
    if (option.durationMinutes !== Number(serviceDuration))
      changeServiceDuration(String(option.durationMinutes));
    setServiceAmount(dollars(option.priceCents));
  }

  function updateAddon(key: string, changes: Partial<AddonDraft>) {
    setDraftDirty(true);
    setAddons((current) =>
      current.map((item) => (item.key === key ? { ...item, ...changes } : item)),
    );
  }

  function changeAddonDuration(key: string, durationMinutes: string) {
    const nextAddons = addons.map((item) =>
      item.key === key ? { ...item, durationMinutes } : item,
    );
    updateAddon(key, { durationMinutes });
    if (startAt) {
      setEndAt(
        sameDayRecordTimeAfterDuration(
          startAt,
          configuredDuration(serviceDuration, nextAddons),
          timezone,
        ),
      );
    }
  }

  function selectAddon(key: string, value: string) {
    if (value === "__custom__") {
      const nextAddon = {
        sourceItemId: value,
        name: "",
        shortName: "",
        amount: "",
        durationMinutes: "",
        commissionPercent: "",
      };
      updateAddon(key, nextAddon);
      if (startAt) {
        setEndAt(
          sameDayRecordTimeAfterDuration(
            startAt,
            configuredDuration(
              serviceDuration,
              addons.map((item) => (item.key === key ? { ...item, ...nextAddon } : item)),
            ),
            timezone,
          ),
        );
      }
      return;
    }
    const item = catalog.addonItems.find((candidate) => candidate.id === value);
    if (!item) return;
    const nextAddon = {
      sourceItemId: item.id,
      name: item.name,
      shortName: item.shortName,
      amount: dollars(item.amountCents),
      durationMinutes: item.durationMinutes?.toString() ?? "",
      commissionPercent: "",
    };
    updateAddon(key, nextAddon);
    if (startAt) {
      setEndAt(
        sameDayRecordTimeAfterDuration(
          startAt,
          configuredDuration(
            serviceDuration,
            addons.map((item) => (item.key === key ? { ...item, ...nextAddon } : item)),
          ),
          timezone,
        ),
      );
    }
  }

  function addAddon() {
    const firstAddon = catalog.addonItems.find((item) => item.isEnabled && !item.deletedAt);
    const nextAddon = firstAddon
      ? addonFromItem(firstAddon)
      : {
          key: crypto.randomUUID(),
          sourceItemId: "__custom__",
          name: "",
          shortName: "",
          amount: "",
          durationMinutes: "",
          commissionPercent: "",
        };
    setDraftDirty(true);
    setAddons((current) => [...current, nextAddon]);
    if (startAt) {
      setEndAt(
        sameDayRecordTimeAfterDuration(
          startAt,
          configuredDuration(serviceDuration, [...addons, nextAddon]),
          timezone,
        ),
      );
    }
  }

  function removeAddon(item: AddonDraft) {
    setDraftDirty(true);
    setAddons((current) => current.filter((candidate) => candidate.key !== item.key));
    if (startAt) {
      setEndAt(
        sameDayRecordTimeAfterDuration(
          startAt,
          configuredDuration(
            serviceDuration,
            addons.filter((candidate) => candidate.key !== item.key),
          ),
          timezone,
        ),
      );
    }
  }

  function updateDiscount(key: string, changes: Partial<DiscountDraft>) {
    setDraftDirty(true);
    setDiscounts((current) =>
      current.map((item) => (item.key === key ? { ...item, ...changes } : item)),
    );
  }

  function selectDiscount(key: string, value: string) {
    if (value === "__custom__") {
      updateDiscount(key, {
        sourceItemId: value,
        name: "自定义折扣",
        amount: "0",
      });
      return;
    }
    const item = catalog.discountItems.find((candidate) => candidate.id === value);
    if (item) {
      updateDiscount(key, {
        sourceItemId: item.id,
        name: item.name,
        amount: item.rateBps == null ? dollars(item.amountCents) : `${item.rateBps / 100}%`,
      });
    }
  }

  function removeAutomaticDiscount() {
    setDraftDirty(true);
    setAutomaticDiscountSuppressed(true);
  }

  function buildUpdate(version: number) {
    return buildRecordUpdate(version, {
      record,
      note,
      customerType,
      customerGender,
      employeeId,
      startAt,
      endAt,
      initialStart,
      initialEnd,
      timezone,
      serviceChoice,
      priceChoice,
      savedPriceChoice,
      selectedOption,
      serviceAmount,
      serviceName,
      serviceShortName,
      serviceDuration,
      canManage,
      serviceCommission,
      addons,
      initialAddonSignature,
      discounts,
      initialDiscountSignature,
      automaticDiscountSuppressed,
      dispatchExclusionOverride: isNew ? null : dispatchExclusionOverride,
      isHighlighted,
    });
  }

  async function saveDetails(): Promise<WorkRecord | undefined> {
    const body = buildUpdate(recordVersion);
    if (submitInBackground(`/stores/${storeId}/work-records/${record.id}`, "PATCH", body)) return;
    beginWorkRecordSaveMotion(editorElement.current);
    try {
      const updated = await apiRequest<WorkRecord>(`/stores/${storeId}/work-records/${record.id}`, {
        method: "PATCH",
        idempotent: true,
        body,
      });
      setRecordVersion(updated.version);
      return updated;
    } catch (caught) {
      // Keep the original version: retrying stale fields must not overwrite a concurrent edit.
      throw caught;
    }
  }

  async function run(action: () => Promise<void>) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      cancelWorkRecordSaveMotion(editorElement.current);
      if (caught instanceof ApiError && caught.code === "BUSINESS_DAY_CLOSED") {
        setBlockedBusinessDate(
          closedRecordBusinessDate(caught.latestResource, record.businessDate),
        );
      }
      setError(errorMessage(caught));
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  async function finish(savedRecordId: string | undefined) {
    browserStorage.removeItem(draftKey);
    try {
      await onChanged();
    } finally {
      editorElement.current?.setAttribute("data-motion-skip-exit", "");
      await absorbWorkRecordDialog(editorElement.current, savedRecordId);
      showSaved(isNew);
      onSaved();
      onClose();
    }
  }

  async function deleteRecord() {
    try {
      const deleted = await apiRequest<WorkRecord>(`/stores/${storeId}/work-records/${record.id}`, {
        method: "DELETE",
        idempotent: true,
        body: { version: record.version },
      });
      const motion = beginWorkRecordDeleteMotion(record.id);
      browserStorage.removeItem(draftKey);
      showDeleted(storeId, deleted, onChanged, motion.cancel);
      (onDeleted ?? onSaved)();
      onClose();
      try {
        await onChanged();
      } finally {
        await motion.finished;
        motion.cancel();
      }
    } finally {
      setDeleteConfirming(false);
    }
  }

  async function saveDetailedRecord() {
    const details = buildUpdate(recordVersion);
    let payment: Record<string, unknown> = {
      version: recordVersion,
      cashServiceCents: 0,
      cardServiceCents: 0,
      cashTipCents: 0,
      cardTipCents: 0,
      giftCardServiceCents: 0,
      giftCardTipCents: 0,
      giftCardSerialNumber: null,
    };
    if (willConfirmPayment) {
      const servicePayments: Record<string, number> = {};
      if (cashService !== "") servicePayments.cashServiceCents = cents(cashService, "现金大费");
      if (cardService !== "") servicePayments.cardServiceCents = cents(cardService, "刷卡大费");
      let giftCardPayment: Record<string, string | number | boolean | null> = {
        giftCardServiceCents: 0,
        giftCardTipCents: 0,
      };
      if (usesGiftCard) {
        const serialNumber = giftCardSerialNumber.trim();
        if (!serialNumber) throw new Error("请填写礼物卡序列号或用户名");
        const giftCardServiceCents =
          giftCardService === "" ? 0 : cents(giftCardService, "礼物卡大费");
        const giftCardTipCents = giftCardTip === "" ? 0 : cents(giftCardTip, "礼物卡小费");
        if (giftCardServiceCents + giftCardTipCents <= 0) {
          throw new Error("使用礼物卡时，大费或小费金额必须大于 0");
        }
        servicePayments.giftCardServiceCents = giftCardServiceCents;
        giftCardPayment = {
          giftCardSerialNumber: serialNumber,
          giftCardServiceCents,
          giftCardTipCents,
        };
      }
      const tipPayments = {
        cashTipCents: cashTip === "" ? 0 : cents(cashTip, "现金小费"),
        cardTipCents: cardTip === "" ? 0 : cents(cardTip, "刷卡小费"),
      };
      if (Object.keys(servicePayments).length === 0) {
        throw new Error("现金、刷卡和礼物卡大费至少填写一项；免费服务请填写 0");
      }
      payment = { version: recordVersion, ...servicePayments, ...tipPayments, ...giftCardPayment };
    }
    let handoffFields: {
      handoffSplit?: { recipientMembershipId: string; amountCents: number } | null;
    } = {};
    if (usesHandoff && willConfirmPayment) {
      if (!handoffRecipient || handoffRecipient === employeeId)
        throw new Error("请选择另一位员工收取分成");
      const amountCents = cents(handoffAmount, "分成实付金额");
      if (amountCents <= 0) throw new Error("分成金额必须大于 0");
      handoffFields = { handoffSplit: { recipientMembershipId: handoffRecipient, amountCents } };
    } else if (usesHandoff && !record.handoffAmountCents) {
      throw new Error("确认客人付款后才可登记接手分成");
    } else if (record.handoffAmountCents) {
      handoffFields = { handoffSplit: null };
    }
    let saved: WorkRecord;
    if (isNew) {
      const body = {
        create: {
          employeeMembershipId: employeeId,
          startAt: zonedLocalToIso(startAt, timezone),
          ...(serviceChoice === "__unassigned__"
            ? { durationMinutes: serviceDurationValue(serviceDuration) }
            : {}),
          serviceItemId: details.serviceItemId,
          serviceDurationMinutes: details.serviceDurationMinutes,
          servicePriceOptionId: details.servicePriceOptionId,
          customService: details.customService,
          isHighlighted,
          isDispatchExcluded: dispatchExclusionOverride ?? (record.isDispatchExcluded || undefined),
          customerType,
          customerGender,
        },
        details,
        ...(willConfirmPayment ? { payment } : {}),
        ...handoffFields,
      };
      if (submitInBackground(`/stores/${storeId}/work-records/detailed`, "POST", body)) return;
      const motion = beginWorkRecordSaveMotion(editorElement.current);
      saved = await apiRequest<WorkRecord>(`/stores/${storeId}/work-records/detailed`, {
        method: "POST",
        idempotent: true,
        body,
      });
      if (saved?.id) motion?.prepareTarget?.(saved.id);
    } else {
      if (
        submitInBackground(`/stores/${storeId}/work-records/${record.id}/save`, "POST", {
          details,
          payment,
          ...handoffFields,
        })
      )
        return;
      beginWorkRecordSaveMotion(editorElement.current);
      saved = await apiRequest<WorkRecord>(`/stores/${storeId}/work-records/${record.id}/save`, {
        method: "POST",
        idempotent: true,
        body: { details, payment, ...handoffFields },
      });
    }
    await finish(saved?.id ?? (isNew ? undefined : record.id));
  }

  const willConfirmPayment = shouldConfirmPaymentOnSave({
    status: record.status,
    cashService,
    cardService,
    usesGiftCard,
    giftCardSerialNumber,
    giftCardService,
    cashTip,
    cardTip,
    giftCardTip,
  });

  async function reopenDay() {
    await reopenRecordBusinessDay(storeId, closedBusinessDate ?? record.businessDate.slice(0, 10));
    setBlockedBusinessDate(null);
    await (onDayReopened ?? onChanged)();
  }

  async function saveRecord() {
    if (dayClosed) return;
    if (serviceChoice === "__unassigned__" && willConfirmPayment) throw new Error("请先选择项目");
    if (!startTimeValid) throw new Error("请选择有效的开始时间");
    const timeError = recordTimeError(startAt, endAt);
    if (timeError) throw new Error(timeError);
    if (isNew || usesHandoff || willConfirmPayment || record.status === "CONFIRMED") {
      await saveDetailedRecord();
      return;
    }
    const saved = await saveDetails();
    if (!onSubmitSave) await finish(saved?.id ?? record.id);
  }

  function saveOnEnter(event: KeyboardEvent<HTMLElement>) {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.repeat ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.closest(
        'textarea, button, select, a[href], [contenteditable]:not([contenteditable="false"]), input[type="checkbox"], input[type="radio"]',
      )
    )
      return;
    event.preventDefault();
    if (!busy && !dayClosed) void run(saveRecord);
  }

  const draftMainAmount = draftCents(serviceAmount);
  const draftAddonAmounts = addons.map((item) => draftCents(item.amount));
  const draftGross =
    draftMainAmount !== null && draftAddonAmounts.every((value) => value !== null)
      ? draftMainAmount + draftAddonAmounts.reduce<number>((sum, value) => sum + (value ?? 0), 0)
      : null;
  const draftDiscountAmounts = discounts.map((item) => {
    if (draftGross === null) return null;
    try {
      const parsed = parseDiscountInput(item.amount);
      return Number(
        calculateDiscountAmount(BigInt(draftGross), BigInt(parsed.amountCents), parsed.rateBps),
      );
    } catch {
      return null;
    }
  });
  const selectedCatalogService = catalog.serviceItems.find(
    (item) => item.id === serviceChoice && item.isEnabled && !item.deletedAt,
  );
  const selectedOption = selectedCatalogService?.priceOptions.find(
    (option) => option.id === priceChoice,
  );
  const historicalPriceChoice =
    service?.sourceServiceItemId === serviceChoice &&
    !selectedCatalogService?.priceOptions.some((option) => option.id === savedPriceChoice)
      ? savedPriceChoice
      : null;
  const serviceDiscountRule =
    service && service.sourceServiceItemId === serviceChoice && priceChoice === savedPriceChoice
      ? service
      : selectedOption;
  const manualDiscountTotal = draftDiscountAmounts.every((value) => value !== null)
    ? draftDiscountAmounts.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
  const { weekdayCents, serviceCents } =
    !automaticDiscountSuppressed &&
    serviceChoice !== "__unassigned__" &&
    draftMainAmount !== null &&
    draftGross !== null &&
    manualDiscountTotal !== null
      ? calculateWorkRecordAutomaticDiscounts({
          settings: {
            ...autoDiscountSettings,
            mondayThursdayAutoDiscountThresholdCents: BigInt(
              autoDiscountSettings.mondayThursdayAutoDiscountThresholdCents,
            ),
            mondayThursdayAutoDiscountAmountCents: BigInt(
              autoDiscountSettings.mondayThursdayAutoDiscountAmountCents,
            ),
          },
          businessDate: startAt.slice(0, 10) || businessDate,
          grossFeeBaseCents: BigInt(draftGross),
          service: {
            amountCents: BigInt(draftMainAmount),
            automaticDiscountAmountCents: BigInt(
              serviceDiscountRule?.automaticDiscountAmountCents ?? 0,
            ),
            automaticDiscountRateBps: serviceDiscountRule?.automaticDiscountRateBps ?? null,
          },
          manualDiscountTotalCents: BigInt(manualDiscountTotal),
          isHighlighted,
        })
      : { weekdayCents: 0n, serviceCents: 0n };
  const draftAutomaticDiscount = Number(weekdayCents + serviceCents);
  const draftDiscountTotal =
    manualDiscountTotal === null ? null : manualDiscountTotal + draftAutomaticDiscount;
  const draftDiscounted =
    draftGross !== null && draftDiscountTotal !== null ? draftGross - draftDiscountTotal : null;
  const draftCashService = draftCents(cashService || "0");
  const draftCardService = draftCents(cardService || "0");
  const draftGiftCardService = draftCents(usesGiftCard ? giftCardService || "0" : "0");
  const draftServicePaid =
    cashService !== "" || cardService !== "" || usesGiftCard
      ? draftCashService !== null && draftCardService !== null && draftGiftCardService !== null
        ? draftCashService + draftCardService + draftGiftCardService
        : null
      : null;
  const [timeNotice, setTimeNotice] = useAutoDismissState<string | null>(null);
  useEffect(() => {
    setTimeNotice(recordTimeError(startAt, endAt));
  }, [startAt, endAt, setTimeNotice]);

  const serviceSection = (
    <section className="record-service-section" aria-labelledby="record-service-title">
      <h3 id="record-service-title">项目与金额</h3>
      <div className="record-service-fields">
        <label className="field-label record-service-fields__project">
          主要项目
          <select value={serviceChoice} onChange={(event) => chooseService(event.target.value)}>
            {!service && <option value="__unassigned__">暂不选择项目</option>}
            {serviceChoice !== "__custom__" &&
              serviceChoice !== "__unassigned__" &&
              !catalog.serviceItems.some(
                (item) => item.id === serviceChoice && item.isEnabled && !item.deletedAt,
              ) && <option value={serviceChoice}>{service?.name ?? "历史项目"}（历史项目）</option>}
            {catalog.serviceItems
              .filter((item) => item.isEnabled && !item.deletedAt)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.fullName}
                </option>
              ))}
            <option value="__custom__">自定义项目</option>
          </select>
        </label>
        <label className="field-label record-service-fields__employee">
          所属员工
          <select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
            {members
              .filter((member) => member.status === "ACTIVE" && member.isServiceProvider)
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
          </select>
        </label>
        {serviceChoice === "__custom__" && (
          <>
            <label className="field-label">
              项目名称
              <input value={serviceName} onChange={(event) => setServiceName(event.target.value)} />
            </label>
            <label className="field-label">
              项目简称
              <input
                value={serviceShortName}
                onChange={(event) => setServiceShortName(event.target.value)}
              />
            </label>
            <label className="field-label">
              时长（分钟）
              <NumericInput
                inputMode="numeric"
                value={serviceDuration}
                onChange={(event) => changeServiceDuration(event.target.value)}
              />
            </label>
          </>
        )}
        {serviceChoice === "__unassigned__" && (
          <label className="field-label">
            时长（分钟）
            <input value={serviceDuration} readOnly />
          </label>
        )}
        {serviceChoice !== "__custom__" && serviceChoice !== "__unassigned__" && (
          <label className="field-label">
            项目时长与价格
            <select
              value={selectedOption || historicalPriceChoice === priceChoice ? priceChoice : ""}
              onChange={(event) => chooseServicePrice(event.target.value)}
            >
              <option value="" disabled>
                请选择时长与价格
              </option>
              {historicalPriceChoice && service && (
                <option value={historicalPriceChoice}>
                  {service.durationMinutes} 分钟 ·{" "}
                  {formatUsdPrecise(service.catalogPriceCents ?? service.amountCents)}
                  {service.priceOptionLabel && ` · ${service.priceOptionLabel}`}（历史档位）
                </option>
              )}
              {selectedCatalogService?.priceOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.durationMinutes} 分钟 · {formatUsdPrecise(option.priceCents)}
                  {option.priceOptionLabel && ` · ${option.priceOptionLabel}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field-label">
          主要项目金额（美元）
          <NumericInput
            inputMode="decimal"
            value={serviceAmount}
            disabled={serviceChoice === "__unassigned__"}
            onChange={(event) => setServiceAmount(event.target.value)}
          />
        </label>
        <label className="field-label record-service-fields__commission">
          提成（%）
          <NumericInput
            inputMode="decimal"
            value={serviceCommission}
            placeholder="按规则"
            disabled={!canManage || serviceChoice === "__unassigned__"}
            onChange={(event) => setServiceCommission(event.target.value)}
          />
          {!canManage && <small>只有店长或经理可以修改</small>}
        </label>
        <div className="record-service-fields__clock">
          <div
            className="field-label"
            role="group"
            aria-label="开始时间"
            data-record-detail-part="time"
          >
            开始时间
            <WorkTimeInput
              value={startAt.slice(11)}
              onChange={(value) => changeStartAt(`${startAt.slice(0, 10)}T${value}`)}
              onValidityChange={setStartTimeValid}
              inferPeriod
            />
          </div>
          <div className="customer-switches">
            <CustomerTypeSwitch
              value={customerType}
              disabled={busy || dayClosed}
              onChange={(value) => {
                setDraftDirty(true);
                setCustomerType(value);
              }}
            />
            <CustomerGenderSwitch
              value={customerGender}
              disabled={busy || dayClosed}
              onChange={(value) => {
                setDraftDirty(true);
                setCustomerGender(value);
              }}
            />
          </div>
        </div>
      </div>
      {timeNotice && (
        <p className="form-error" role="alert">
          {timeNotice}
        </p>
      )}
    </section>
  );
  const payerRole = members.find((member) => member.id === employeeId)?.role;
  const handoffFromDrawer =
    employeeId === record.employeeMembershipId && record.handoffFromDrawer != null
      ? record.handoffFromDrawer
      : payerRole === "OWNER" || payerRole === "MANAGER";
  const handoffRecipients = members.filter(
    (member) =>
      member.id !== employeeId &&
      ((member.status === "ACTIVE" && member.isServiceProvider) ||
        member.id === record.handoffRecipientMembershipId),
  );
  const paymentSection = (
    <section className="record-payment-section" aria-labelledby="record-payment-title">
      <h3 id="record-payment-title" tabIndex={-1}>
        客人付款
      </h3>
      <dl className="amount-explainer" aria-label="本单金额摘要">
        <div>
          <dt>折后应收</dt>
          <dd data-record-detail-part={record.status === "PENDING_PAYMENT" ? "payment" : undefined}>
            {draftDiscounted === null
              ? "未填写"
              : serviceCents > 0n && draftDiscounted % 100 !== 0
                ? formatUsdPrecise(draftDiscounted)
                : formatUsd(draftDiscounted)}
          </dd>
        </div>
        <div>
          <dt>实收服务费</dt>
          <dd data-record-detail-part={record.status === "CONFIRMED" ? "payment" : undefined}>
            {draftServicePaid === null ? "未填写" : formatUsd(draftServicePaid)}
          </dd>
        </div>
        <div>
          <dt>折扣前大费</dt>
          <dd data-record-detail-part="gross">
            {draftGross === null
              ? serviceChoice === "__unassigned__"
                ? "未填写"
                : "请检查金额"
              : formatUsd(draftGross)}
          </dd>
        </div>
        <div>
          <dt>已保存员工大费工资</dt>
          <dd>{service ? formatUsd(record.totalLargeFeeWageCents) : "未填写"}</dd>
        </div>
      </dl>
      <div className="payment-method-rows">
        <div className="payment-method-row payment-method-row--labels" aria-hidden="true">
          <span>支付方式</span>
          <span>大费</span>
          <span data-record-detail-part="tip">小费</span>
        </div>
        <div className="payment-method-row" role="group" aria-label="刷卡">
          <strong>刷卡</strong>
          <div className="field-label">
            <NumericInput
              id="record-card-service"
              aria-label="刷卡大费（美元）"
              inputMode="decimal"
              placeholder="可留空"
              value={cardService}
              onChange={(event) => setCardService(event.target.value)}
            />
          </div>
          <div className="field-label">
            <NumericInput
              aria-label="刷卡小费（美元）"
              inputMode="decimal"
              placeholder="空白按 0"
              value={cardTip}
              onChange={(event) => setCardTip(event.target.value)}
            />
          </div>
        </div>
        <div className="payment-method-row" role="group" aria-label="现金">
          <strong>现金</strong>
          <div className="field-label">
            <NumericInput
              aria-label="现金大费（美元）"
              inputMode="decimal"
              placeholder="可留空"
              value={cashService}
              onChange={(event) => setCashService(event.target.value)}
            />
          </div>
          <div className="field-label">
            <NumericInput
              aria-label="现金小费（美元）"
              inputMode="decimal"
              placeholder="空白按 0"
              value={cashTip}
              onChange={(event) => setCashTip(event.target.value)}
            />
          </div>
        </div>
      </div>
      <label className="gift-card-toggle">
        <input
          type="checkbox"
          checked={usesGiftCard}
          onChange={(event) => setUsesGiftCard(event.target.checked)}
        />{" "}
        使用礼物卡付款
      </label>
      {usesGiftCard && (
        <div className="editor-grid editor-grid--gift-card" data-motion-content>
          <GiftCardIdentityField
            value={giftCardSerialNumber}
            onChange={setGiftCardSerialNumber}
            disabled={busy}
          />
          <label className="field-label">
            礼物卡大费（美元）
            <NumericInput
              inputMode="decimal"
              placeholder="可填 0"
              value={giftCardService}
              onChange={(event) => setGiftCardService(event.target.value)}
            />
          </label>
          <label className="field-label">
            礼物卡小费（美元）
            <NumericInput
              inputMode="decimal"
              placeholder="可填 0"
              value={giftCardTip}
              onChange={(event) => setGiftCardTip(event.target.value)}
            />
          </label>
        </div>
      )}
      <label className="gift-card-toggle">
        <input
          type="checkbox"
          checked={usesHandoff}
          onChange={(event) => setUsesHandoff(event.target.checked)}
          disabled={busy || dayClosed}
          aria-controls={usesHandoff ? "record-handoff-fields" : undefined}
        />{" "}
        接手分成
      </label>
      {usesHandoff && (
        <div
          id="record-handoff-fields"
          className="editor-grid editor-grid--handoff"
          data-motion-content
        >
          <label className="field-label">
            分给谁
            <select
              value={handoffRecipient === employeeId ? "" : handoffRecipient}
              disabled={busy || dayClosed}
              onChange={(event) => setHandoffRecipient(event.target.value)}
            >
              <option value="">请选择收款员工</option>
              {handoffRecipient &&
                handoffRecipient !== employeeId &&
                handoffRecipient === record.handoffRecipientMembershipId &&
                !handoffRecipients.some((member) => member.id === handoffRecipient) && (
                  <option value={handoffRecipient}>已保存的收款员工</option>
                )}
              {handoffRecipients.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            分成实付金额（美元）
            <NumericInput
              inputMode="decimal"
              value={handoffAmount}
              disabled={busy || dayClosed}
              onChange={(event) => setHandoffAmount(event.target.value)}
            />
          </label>
          <p className="empty-note">
            {handoffFromDrawer ? "实付后扣店内现金余额及实付日总收入" : "实付后扣本单员工现金收入"}
          </p>
        </div>
      )}
    </section>
  );

  return (
    <div
      className={`modal-backdrop modal-backdrop--editor${centered ? " modal-backdrop--record-detail" : ""}`}
      role="presentation"
    >
      <section
        ref={editorPanelRef}
        tabIndex={-1}
        className={`record-editor${centered ? " record-editor--card-detail" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-title"
        onFocusCapture={selectEditorInput}
        onClick={selectEditorInput}
        onChangeCapture={() => setDraftDirty(true)}
        onKeyDown={saveOnEnter}
      >
        <header className="modal-heading sticky-heading" ref={editorHeading}>
          <h2 id="record-title" data-record-detail-part="service">
            {isNew ? "详细记工" : (service?.name ?? "记工详情")}
          </h2>
          <div className="record-editor-heading-actions">
            <button
              className={`highlight-toggle dispatch-excluded-toggle${isDispatchExcluded ? " active" : ""}`}
              type="button"
              aria-pressed={isDispatchExcluded}
              disabled={busy}
              onClick={() => {
                setDraftDirty(true);
                setDispatchExclusionOverride(!isDispatchExcluded);
              }}
            >
              不算排工
            </button>
            <button
              className={`highlight-toggle${isHighlighted ? " active" : ""}`}
              type="button"
              aria-pressed={isHighlighted}
              disabled={busy}
              onClick={() => {
                setDraftDirty(true);
                setIsHighlighted((current) => !current);
              }}
            >
              <span aria-hidden="true">★</span>
              {isHighlighted ? "已高亮" : "高亮标记"}
            </button>
            <button className="close-button" type="button" onClick={onClose} disabled={busy}>
              关闭
            </button>
          </div>
        </header>
        {closedBusinessDate && (
          <p className="record-closed-note">
            <time>{closedBusinessDate}</time>
            <span>这个营业日已经日结，请先取消日结再保存。</span>
          </p>
        )}
        <div className="record-editor-main">
          {isNew && serviceSection}
          {paymentSection}
          {!isNew && serviceSection}
        </div>

        <div className="editor-section record-adjustments">
          <section className="record-adjustments__section" aria-labelledby="record-addons-title">
            <div className="section-heading">
              <h3 id="record-addons-title" tabIndex={-1}>
                额外项目
              </h3>
              <button type="button" onClick={addAddon}>
                ＋ 添加
              </button>
            </div>
            {addons.length === 0 && <p className="empty-note">本单没有额外项目</p>}
            {addons.map((item) => (
              <div className="line-item line-item--addon" key={item.key} data-motion-content>
                <label className="field-label line-item__wide">
                  额外项目
                  <select
                    value={item.sourceItemId}
                    onChange={(event) => selectAddon(item.key, event.target.value)}
                  >
                    {catalog.addonItems
                      .filter((candidate) => candidate.isEnabled && !candidate.deletedAt)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                    <option value="__custom__">自定义额外项目</option>
                  </select>
                </label>
                {item.sourceItemId === "__custom__" && (
                  <label className="field-label line-item__wide" data-motion-content>
                    额外项目名称
                    <input
                      aria-label="额外项目名称"
                      placeholder="额外项目名称"
                      value={item.name}
                      onChange={(event) =>
                        updateAddon(item.key, {
                          name: event.target.value,
                          shortName: event.target.value.slice(0, 30),
                        })
                      }
                    />
                  </label>
                )}
                <label className="field-label">
                  金额（美元）
                  <NumericInput
                    aria-label="额外项目金额"
                    inputMode="decimal"
                    placeholder="金额"
                    value={item.amount}
                    onChange={(event) => updateAddon(item.key, { amount: event.target.value })}
                  />
                </label>
                <label className="field-label">
                  加时（分钟）
                  <NumericInput
                    aria-label="额外项目加时分钟"
                    inputMode="numeric"
                    placeholder="加时分钟"
                    value={item.durationMinutes}
                    onChange={(event) => changeAddonDuration(item.key, event.target.value)}
                  />
                </label>
                {canManage && (
                  <label className="field-label">
                    提成（%）
                    <NumericInput
                      aria-label="额外项目提成百分比"
                      inputMode="decimal"
                      placeholder="提成 %（留空按规则）"
                      value={item.commissionPercent}
                      onChange={(event) =>
                        updateAddon(item.key, { commissionPercent: event.target.value })
                      }
                    />
                  </label>
                )}
                <button className="danger-link" type="button" onClick={() => removeAddon(item)}>
                  移除
                </button>
              </div>
            ))}
          </section>

          <section className="record-adjustments__section" aria-labelledby="record-discounts-title">
            <div className="section-heading">
              <h3 id="record-discounts-title" tabIndex={-1}>
                折扣
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDraftDirty(true);
                  setDiscounts((current) => [
                    ...current,
                    catalog.discountItems[0]
                      ? discountFromItem(catalog.discountItems[0])
                      : {
                          key: crypto.randomUUID(),
                          sourceItemId: "__custom__",
                          name: "自定义折扣",
                          amount: "0",
                        },
                  ]);
                }}
              >
                ＋ 添加
              </button>
            </div>
            {automaticDiscountSuppressed ? (
              <div className="automatic-discount-line automatic-discount-line--removed">
                <div>
                  <strong>本单已手动移除自动折扣</strong>
                  <small>仅停用本单的自动折扣。</small>
                </div>
                <button
                  className="secondary-action compact"
                  type="button"
                  onClick={() => {
                    setDraftDirty(true);
                    setAutomaticDiscountSuppressed(false);
                  }}
                >
                  恢复自动折扣
                </button>
              </div>
            ) : (
              draftAutomaticDiscount > 0 && (
                <div className="automatic-discount-line">
                  <div>
                    {serviceCents > 0n && (
                      <div className="automatic-discount-entry">
                        <strong>项目时长自动折扣</strong>
                        <span>−{formatUsdPrecise(Number(serviceCents))}</span>
                      </div>
                    )}
                    {weekdayCents > 0n && (
                      <div className="automatic-discount-entry">
                        <strong>周一至周四自动折扣</strong>
                        <span>−{formatUsdPrecise(Number(weekdayCents))}</span>
                      </div>
                    )}
                  </div>
                  <button className="danger-link" type="button" onClick={removeAutomaticDiscount}>
                    移除自动折扣
                  </button>
                </div>
              )
            )}
            {isHighlighted &&
              !automaticDiscountSuppressed &&
              autoDiscountSettings.mondayThursdayAutoDiscountEnabled && (
                <p className="field-help">高亮记工不应用周一至周四自动折扣。</p>
              )}
            {discounts.some((item) => item.amount.trim().endsWith("%")) && (
              <p className="field-help">百分比按大费与加项合计计算。</p>
            )}
            {discounts.length === 0 &&
              draftAutomaticDiscount === 0 &&
              !automaticDiscountSuppressed && <p className="empty-note">本单没有折扣</p>}
            {discounts.map((item) => (
              <div className="line-item" key={item.key} data-motion-content>
                <label className="field-label line-item__wide">
                  折扣项目
                  <select
                    value={item.sourceItemId}
                    onChange={(event) => selectDiscount(item.key, event.target.value)}
                  >
                    {catalog.discountItems
                      .filter((candidate) => candidate.isEnabled && !candidate.deletedAt)
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                    <option value="__custom__">自定义折扣</option>
                  </select>
                </label>
                {item.sourceItemId === "__custom__" && (
                  <label className="field-label line-item__wide" data-motion-content>
                    折扣名称
                    <input
                      aria-label="折扣名称"
                      value={item.name}
                      onChange={(event) => updateDiscount(item.key, { name: event.target.value })}
                    />
                  </label>
                )}
                <label className="field-label line-item__wide">
                  折扣金额或百分比
                  <NumericInput
                    aria-label="折扣金额或百分比"
                    inputMode="decimal"
                    allowPercent
                    placeholder="例如 10 或 10%"
                    value={item.amount}
                    onChange={(event) => updateDiscount(item.key, { amount: event.target.value })}
                  />
                </label>
                <button
                  className="danger-link"
                  type="button"
                  onClick={() => {
                    setDraftDirty(true);
                    setDiscounts((current) =>
                      current.filter((candidate) => candidate.key !== item.key),
                    );
                  }}
                >
                  移除
                </button>
              </div>
            ))}
          </section>
        </div>

        <section className="editor-section">
          <label className="field-label">
            备注
            <textarea
              rows={3}
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </section>

        {error &&
          createPortal(
            <div className="record-error-toast" role="alert" aria-atomic="true">
              {error}
            </div>,
            document.body,
          )}
        <footer className="editor-actions">
          {!isNew && (
            <button
              className={`delete-record${deleteConfirming ? " delete-record--confirming" : ""}`}
              type="button"
              aria-label={deleteConfirming ? "确认删除" : "删除记录"}
              disabled={busy || dayClosed}
              onBlur={() => setDeleteConfirming(false)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && deleteConfirming) {
                  event.preventDefault();
                  event.stopPropagation();
                  setDeleteConfirming(false);
                }
              }}
              onClick={() => {
                if (deleteConfirming) void run(deleteRecord);
                else setDeleteConfirming(true);
              }}
            >
              <span className="delete-record__label" aria-hidden={deleteConfirming}>
                删除记录
              </span>
              <span className="delete-record__confirmation" aria-hidden={!deleteConfirming}>
                确认删除
              </span>
            </button>
          )}
          <div className="editor-save-actions">
            {dayClosed && canManage && (
              <button
                className="secondary-action"
                type="button"
                disabled={busy}
                onClick={() => run(reopenDay)}
              >
                取消日结
              </button>
            )}
            {!dayClosed && (
              <span className="record-save-status" role="status">
                {willConfirmPayment ? "保存后已结账" : "保存后待结账"}
              </span>
            )}
            <button
              className="primary-action"
              type="button"
              aria-keyshortcuts="Enter"
              disabled={busy || dayClosed}
              onClick={() => run(saveRecord)}
            >
              {busy ? "处理中…" : "保存"}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
