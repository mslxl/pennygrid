// Every type an account can have, as the badges they carry everywhere else.

import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { AccountTypeBadge } from "../ui/pickers";
import { ACCOUNT_TYPE_SECTIONS, typeName, type AccountType } from "./accountTypes";

/** One grid, the sections only titled: many types in view at once. */
export function AccountTypeGrid(props: { testID: string; selected?: string; onPick: (type: AccountType) => void }) {
  return (
    <View class="-mx-1 gap-3">
      <Each of={ACCOUNT_TYPE_SECTIONS} key={(section) => section.id}>
        {(section) => (
          <View>
            <Text class="px-1 pb-0.5 text-xs font-medium text-muted-foreground">{t(`accounts.section.${section().id}`)}</Text>
            <View class="flex-row flex-wrap">
              <Each of={section().types} key={(item) => item.id}>
                {(item) => (
                  <View
                    role="button"
                    testID={`${props.testID}-${item().id}`}
                    accessibilityLabel={typeName(item().id)}
                    onPress={() => props.onPick(item())}
                    class="items-center gap-1 rounded-(--radius) px-0.5 py-1.5 active:bg-muted"
                    classList={{ "bg-muted": props.selected === item().id }}
                    // A hair under a fifth: five always fit on a row.
                    style={{ width: "19.9%" }}
                  >
                    <AccountTypeBadge icon={item().icon} />
                    <Text class="line-clamp-1 text-center text-foreground" style={{ fontSize: 11 }}>
                      {typeName(item().id)}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
