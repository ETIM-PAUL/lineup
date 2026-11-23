//! Just enough of Metaplex Core to create a collection and an asset with an Attributes plugin, written by hand.
//! The `mpl-core` crate pulls in a different Solana type generation than Anchor 1.x, so this encodes the two
//! instructions directly. Layouts are from mpl-core 0.12.1 (`create_v2.rs`, `create_collection_v2.rs`, `plugin.rs`) and
//! are checked in tests/case_file.rs by running the real Core program.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};

pub const MPL_CORE_ID: Pubkey = pubkey!("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

const CREATE_V2: u8 = 20;
const CREATE_COLLECTION_V2: u8 = 21;
/// Index of `Plugin::Attributes` in the Plugin enum.
const PLUGIN_ATTRIBUTES: u8 = 6;

fn put_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(&(s.len() as u32).to_le_bytes());
    out.extend_from_slice(s.as_bytes());
}

/// `CreateV2` data: AccountState, name, uri, an Attributes plugin (update-authority controlled), no adapters.
pub fn create_v2_data(name: &str, uri: &str, attributes: &[(String, String)]) -> Vec<u8> {
    let mut d = vec![CREATE_V2, 0];
    put_str(&mut d, name);
    put_str(&mut d, uri);
    // Option<Vec<PluginAuthorityPair>> = Some([ { plugin: Attributes(list), authority: None } ])
    d.push(1);
    d.extend_from_slice(&1u32.to_le_bytes());
    d.push(PLUGIN_ATTRIBUTES);
    d.extend_from_slice(&(attributes.len() as u32).to_le_bytes());
    for (k, v) in attributes {
        put_str(&mut d, k);
        put_str(&mut d, v);
    }
    d.push(0); // authority: None, so the plugin's authority is the update authority
    d.push(0); // external plugin adapters: None
    d
}

/// `CreateCollectionV2` data: name, uri, no plugins, no adapters.
pub fn create_collection_v2_data(name: &str, uri: &str) -> Vec<u8> {
    let mut d = vec![CREATE_COLLECTION_V2];
    put_str(&mut d, name);
    put_str(&mut d, uri);
    d.push(0);
    d.push(0);
    d
}

/// Optional accounts that are absent are passed as the Core program's own id, as the SDK does.
const ABSENT: Pubkey = MPL_CORE_ID;

pub struct CreateAsset<'a> {
    pub asset: Pubkey,
    pub collection: Pubkey,
    /// The collection's update authority, signing through `invoke_signed`.
    pub authority: Pubkey,
    pub payer: Pubkey,
    pub owner: Pubkey,
    pub name: &'a str,
    pub uri: &'a str,
    pub attributes: &'a [(String, String)],
}

impl CreateAsset<'_> {
    pub fn instruction(&self) -> Instruction {
        Instruction {
            program_id: MPL_CORE_ID,
            accounts: vec![
                AccountMeta::new(self.asset, true),
                AccountMeta::new(self.collection, false),
                AccountMeta::new_readonly(self.authority, true),
                AccountMeta::new(self.payer, true),
                AccountMeta::new_readonly(self.owner, false),
                AccountMeta::new_readonly(ABSENT, false), // update authority: the collection's
                AccountMeta::new_readonly(anchor_lang::system_program::ID, false),
                AccountMeta::new_readonly(ABSENT, false), // log wrapper
            ],
            data: create_v2_data(self.name, self.uri, self.attributes),
        }
    }
}

pub fn create_collection_instruction(
    collection: Pubkey,
    update_authority: Pubkey,
    payer: Pubkey,
    name: &str,
    uri: &str,
) -> Instruction {
    Instruction {
        program_id: MPL_CORE_ID,
        accounts: vec![
            AccountMeta::new(collection, true),
            AccountMeta::new_readonly(update_authority, false),
            AccountMeta::new(payer, true),
            AccountMeta::new_readonly(anchor_lang::system_program::ID, false),
        ],
        data: create_collection_v2_data(name, uri),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_v2_bytes_follow_the_documented_layout() {
        let d = create_v2_data("N", "U", &[("k".into(), "v".into())]);
        let expect: Vec<u8> = [
            &[20u8, 0][..],      // discriminator, AccountState
            &[1, 0, 0, 0, b'N'], // name
            &[1, 0, 0, 0, b'U'], // uri
            &[1],                // Some(plugins)
            &[1, 0, 0, 0],       // one pair
            &[6],                // Plugin::Attributes
            &[1, 0, 0, 0],       // one attribute
            &[1, 0, 0, 0, b'k', 1, 0, 0, 0, b'v'],
            &[0], // authority None
            &[0], // no external adapters
        ]
        .concat();
        assert_eq!(d, expect);
    }

    #[test]
    fn create_collection_bytes() {
        assert_eq!(
            create_collection_v2_data("N", "U"),
            [&[21u8][..], &[1, 0, 0, 0, b'N', 1, 0, 0, 0, b'U', 0, 0]].concat()
        );
    }
}
