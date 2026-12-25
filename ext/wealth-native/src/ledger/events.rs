//! Events: a trip, a move, a wedding — what entries were spent on, across categories.

use super::*;

fn event_map(book: &LoroMap, id: &str) -> Result<LoroMap, String> {
    book.get("events")
        .and_then(ValueExt::map)
        .and_then(|events| events.get(id))
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no event {id}"))
}

/// An entry's event, or empty for none.
pub(super) fn require_event(book: &LoroMap, id: &str) -> Result<(), String> {
    if id.is_empty() { Ok(()) } else { event_map(book, id).map(drop) }
}

fn write_event(event: &LoroMap, name: &str, start_on: &str, end_on: &str) -> Result<(), String> {
    let name = checked_name(name)?;
    let (start_on, end_on) = (start_on.trim(), end_on.trim());
    for day in [start_on, end_on] {
        if !day.is_empty() {
            require_date(day)?;
        }
    }
    if !start_on.is_empty() && !end_on.is_empty() && end_on < start_on {
        return Err("the end day must be on or after the start day".into());
    }
    for (key, value) in [("name", name), ("start_on", start_on), ("end_on", end_on)] {
        event.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn create_event(
    book: &LoroMap,
    command_id: &str,
    name: &str,
    start_on: &str,
    end_on: &str,
) -> Result<(), String> {
    let event = book
        .ensure_mergeable_map("events")
        .and_then(|events| events.ensure_mergeable_map(&format!("event-{command_id}")))
        .map_err(|error| error.to_string())?;
    write_event(&event, name, start_on, end_on)
}

pub(super) fn update_event(
    book: &LoroMap,
    event_id: &str,
    name: &str,
    start_on: &str,
    end_on: &str,
    archived: bool,
) -> Result<(), String> {
    let event = event_map(book, event_id)?;
    write_event(&event, name, start_on, end_on)?;
    event
        .insert("archived", json!(archived))
        .map_err(|error| error.to_string())
}

/// Latest first; those without a day last.
pub(super) fn read_events(book: &LoroMapValue) -> Vec<Event> {
    let mut out: Vec<Event> = book
        .get("events")
        .and_then(LoroValue::as_map)
        .into_iter()
        .flat_map(|events| events.iter())
        .map(|(id, value)| {
            let map = value.as_map();
            Event {
                id: id.clone(),
                name: string_of(map, "name").unwrap_or_default(),
                start_on: string_of(map, "start_on").unwrap_or_default(),
                end_on: string_of(map, "end_on").unwrap_or_default(),
                archived: bool_of(map, "archived"),
            }
        })
        .collect();
    out.sort_by(|a, b| b.start_on.cmp(&a.start_on).then_with(|| a.name.cmp(&b.name)).then_with(|| a.id.cmp(&b.id)));
    out
}
