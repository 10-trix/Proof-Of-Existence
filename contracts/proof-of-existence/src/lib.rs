#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env};

/// Storage key: each hash gets its own persistent entry
#[contracttype]
pub enum DataKey {
    /// Maps a SHA-256 hash to its registration record
    Hash(BytesN<32>),
}

/// Record stored on-chain for each registered hash
#[contracttype]
#[derive(Clone, Debug)]
pub struct HashRecord {
    /// The address that registered this hash
    pub registrar: Address,
    /// Ledger timestamp when the hash was registered
    pub timestamp: u64,
}

#[contract]
pub struct ProofOfExistence;

#[contractimpl]
impl ProofOfExistence {
    /// Store a SHA-256 hash on-chain.
    /// - `registrar`: the account storing the hash (must authorize)
    /// - `hash`: the 32-byte SHA-256 hash of the file
    ///
    /// Panics if the hash is already registered (no overwrites).
    pub fn store_hash(env: Env, registrar: Address, hash: BytesN<32>) {
        // Require the registrar to authorize this call
        registrar.require_auth();

        let key = DataKey::Hash(hash.clone());

        // Check if hash already exists — prevent duplicates
        if env.storage().persistent().has(&key) {
            panic!("hash already registered");
        }

        // Create the record
        let record = HashRecord {
            registrar,
            timestamp: env.ledger().timestamp(),
        };

        // Store in persistent storage
        env.storage().persistent().set(&key, &record);

        // Extend TTL: keep data alive for ~30 days (@ ~5s/ledger ≈ 518,400 ledgers)
        env.storage()
            .persistent()
            .extend_ttl(&key, 500_000, 518_400);
    }

    /// Verify if a hash exists on-chain.
    /// Returns `Some(HashRecord)` if found, `None` otherwise.
    pub fn verify_hash(env: Env, hash: BytesN<32>) -> Option<HashRecord> {
        let key = DataKey::Hash(hash);
        env.storage().persistent().get(&key)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::Env;

    #[test]
    fn test_store_and_verify() {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register(ProofOfExistence, ());
        let client = ProofOfExistenceClient::new(&env, &contract_id);

        let user = Address::generate(&env);

        // Create a fake SHA-256 hash (32 bytes)
        let hash = BytesN::from_array(&env, &[
            0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
            0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10,
            0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18,
            0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x20,
        ]);

        // Set a mock ledger timestamp
        env.ledger().with_mut(|li| {
            li.timestamp = 1_700_000_000;
        });

        // Verify hash does NOT exist yet
        let result = client.verify_hash(&hash);
        assert!(result.is_none());

        // Store the hash
        client.store_hash(&user, &hash);

        // Verify hash NOW exists
        let result = client.verify_hash(&hash);
        assert!(result.is_some());

        let record = result.unwrap();
        assert_eq!(record.registrar, user);
        assert_eq!(record.timestamp, 1_700_000_000);
    }

    #[test]
    #[should_panic(expected = "hash already registered")]
    fn test_duplicate_hash_rejected() {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register(ProofOfExistence, ());
        let client = ProofOfExistenceClient::new(&env, &contract_id);

        let user = Address::generate(&env);

        let hash = BytesN::from_array(&env, &[0xAA; 32]);

        // Store once — should succeed
        client.store_hash(&user, &hash);

        // Store again — should panic
        client.store_hash(&user, &hash);
    }
}
