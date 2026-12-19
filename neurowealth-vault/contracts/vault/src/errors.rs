//! Compatibility module; the live contract error enum is defined in `lib.rs`.

pub use crate::VaultError;

/// Convenience alias for the contract error type used by storage accessors.
///
/// Storage helper accessors return `Result<_, VaultError>` and surface missing
/// required keys as `VaultError::NotInitialized` (or a dedicated
/// missing-storage-key variant) rather than panicking. Re-exporting the enum
/// here lets callers and regression tests reference those variants
/// consistently through the compatibility module.
pub type Error = VaultError;

/// Re-export of the typed storage error variants used by the helper accessors.
///
/// Callers can match on `errors::StorageError::NotInitialized` etc. without
/// depending on the exact location of the enum definition.
pub use crate::VaultError::NotInitialized as StorageNotInitialized;