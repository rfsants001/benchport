import { t } from "../i18n";
import { setLanguage, language } from "../i18n";
export function LanguagePicker() {
  return (
    <label className="language-picker">
      <span>{t("language")}</span>
      <select value={language()} onChange={(e) => setLanguage(e.target.value === "pt-BR" ? "pt-BR" : "en")}>
        <option value="en" lang="en">
          {t("english")}
        </option>
        <option value="pt-BR" lang="pt-BR">
          {t("portugueSBr")}
        </option>
      </select>
    </label>
  );
}
