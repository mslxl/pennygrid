// The language card on the home screen. nsh's `setLocale` changes `t` and
// `Intl` at once; the choice is saved so the next launch opens the same way.

import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { chooseLocale, localeChoice, type LocaleChoice } from "../i18n";
import { Card, Chip, SectionLabel } from "../ui/ui";

const CHOICES: { id: LocaleChoice; label: string }[] = [
  { id: "system", label: "language.system" },
  { id: "zh", label: "language.zh" },
  { id: "en", label: "language.en" },
];

/** The three language chips: follow the system, Chinese, English. */
export function LanguageChoices() {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={CHOICES} key={(choice) => choice.id}>
        {(choice) => (
          <Chip
            label={t(choice().label)}
            selected={localeChoice() === choice().id}
            testID={`language-${choice().id}`}
            onPress={() => chooseLocale(choice().id)}
          />
        )}
      </Each>
    </View>
  );
}

export function LanguageCard() {
  return (
    <Card testID="language-card" class="gap-4">
      <View class="gap-1">
        <SectionLabel>{t("language.section")}</SectionLabel>
        <Text class="text-base font-semibold text-foreground">{t("language.title")}</Text>
      </View>
      <LanguageChoices />
    </Card>
  );
}
