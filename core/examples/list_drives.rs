fn main() {
    match grescue_core::list_drives() {
        Ok(d) => println!("{}", serde_json::to_string_pretty(&d).unwrap()),
        Err(e) => eprintln!("error: {e}"),
    }
}
