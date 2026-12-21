#![cfg(target_os = "linux")]

use glib::ToVariant;

// Exercise all five access paths in RUSTSEC-2024-0429 with optimization enabled in CI.
#[test]
fn glib_string_array_iterates_in_both_directions() {
    let values = ["", "Benchport", "ação", "端末", "✓"].to_variant();
    let iter = || values.array_iter_str().unwrap();
    let mut mixed = iter();
    assert_eq!(mixed.next(), Some(""));
    assert_eq!(mixed.next_back(), Some("✓"));
    assert_eq!(mixed.nth(1), Some("ação"));
    assert_eq!(mixed.next_back(), Some("端末"));
    assert_eq!(mixed.next(), None);
    assert_eq!(iter().nth_back(1), Some("端末"));
    assert_eq!(iter().last(), Some("✓"));
}
