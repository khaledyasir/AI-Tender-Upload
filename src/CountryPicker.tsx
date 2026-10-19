import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Globe2 } from "lucide-react";
import { Country, countries, text } from "./lib";
import { onlyAllowed } from "./auth";

const flagSrc = (code: string) => (code === "WW" ? "/flags/global.svg" : `/flags/${code.toLowerCase()}.svg`);

export function CountryPicker({
  selected,
  language,
  onLanguageChange,
  onSelect,
}: {
  selected: Country;
  language: "en" | "ar";
  onLanguageChange: (language: "en" | "ar") => void;
  onSelect: (country: Country) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the region selector when clicking anywhere outside it.
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div className="country-picker" ref={ref}>
      <button
        className="country-picker-button"
        onClick={() => setOpen((isOpen) => !isOpen)}
        aria-expanded={open}
        aria-label={text(language, "Select region and language", "اختيار المنطقة واللغة")}
      >
        <img
          className="country-flag-image"
          src={flagSrc(selected.code)}
          onError={(e) => { e.currentTarget.src = "/flags/global.svg"; }}
          alt=""
        />
        <strong>{language === "ar" ? selected.arabicName : selected.name}</strong>
        <span className="country-abbr">{selected.code}</span>
        <span className="country-language">{language === "en" ? "ENGLISH" : "العربية"}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="country-picker-menu">
          <div className="country-picker-title">
            <Globe2 size={36} />
            <div>
              <strong>{text(language, "Select your region", "اختر المنطقة")}</strong>
              <small>{text(language, "Choose country and preferred language", "اختر الدولة واللغة المفضلة")}</small>
            </div>
          </div>
          <div className="country-picker-list">
            {onlyAllowed(countries).map((country) => (
              <button
                key={country.code}
                className={country.code === selected.code ? "selected" : ""}
                onClick={() => {
                  onSelect(country);
                  setOpen(false);
                }}
              >
                <img
                  className="country-flag-image"
                  src={flagSrc(country.code)}
                  onError={(e) => { e.currentTarget.src = "/flags/global.svg"; }}
                  alt=""
                />
                <span>{country.name} <span className="country-abbr">{country.code}</span></span>
                {country.code === selected.code && <Check size={16} />}
              </button>
            ))}
          </div>
          <div className="country-picker-languages">
            <strong>{text(language, "Select Language", "اختيار اللغة")}</strong>
            <button className={language === "en" ? "selected" : ""} onClick={() => { onLanguageChange("en"); setOpen(false); }}>
              English
            </button>
            <button
              className={language === "ar" ? "selected" : ""}
              onClick={() => { onLanguageChange("ar"); setOpen(false); }}
              dir="rtl"
            >
              العربية
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
