import sqlite3

# Ett steg per version. Ändra aldrig ett steg som släppts, lägg till ett nytt sist:
# vinlistan går inte att återskapa, så tabellerna får aldrig byggas om från noll.
MIGRATIONS = [
    """
    CREATE TABLE wines(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      producer TEXT NOT NULL, name TEXT NOT NULL, vintage INT,
      type TEXT NOT NULL, country TEXT NOT NULL, region TEXT NOT NULL, grapes TEXT NOT NULL,
      drink_from INT, drink_to INT, drink_estimated INT NOT NULL DEFAULT 0,
      quantity INT NOT NULL CHECK(quantity >= 0),
      note TEXT NOT NULL, photo TEXT, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE tastings(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wine_id INT NOT NULL REFERENCES wines(id) ON DELETE CASCADE,
      date TEXT NOT NULL, rating INT, note TEXT NOT NULL);
    CREATE INDEX tastings_wine ON tastings(wine_id);
    """,
    """
    ALTER TABLE wines ADD COLUMN price REAL;
    ALTER TABLE wines ADD COLUMN currency TEXT NOT NULL DEFAULT '';
    ALTER TABLE wines ADD COLUMN store TEXT NOT NULL DEFAULT '';
    ALTER TABLE wines ADD COLUMN store_ref TEXT NOT NULL DEFAULT '';
    ALTER TABLE wines ADD COLUMN food TEXT NOT NULL DEFAULT '';
    ALTER TABLE wines ADD COLUMN food_why TEXT NOT NULL DEFAULT '';
    """,
    """
    ALTER TABLE wines ADD COLUMN framed TEXT;
    CREATE TABLE queue(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      photo TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('väntar','läser','klar','fel')),
      found TEXT, error TEXT NOT NULL DEFAULT '', created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    """,
    """
    ALTER TABLE wines ADD COLUMN guide TEXT;
    """,
    # out=1: drucket ute. I kön är det en bildanteckning som blir en rad i tastings när vinet läggs in
    """
    ALTER TABLE queue ADD COLUMN out INT NOT NULL DEFAULT 0;
    ALTER TABLE queue ADD COLUMN note TEXT NOT NULL DEFAULT '';
    ALTER TABLE queue ADD COLUMN place TEXT NOT NULL DEFAULT '';
    ALTER TABLE queue ADD COLUMN date TEXT;
    ALTER TABLE queue ADD COLUMN rating INT;
    ALTER TABLE tastings ADD COLUMN out INT NOT NULL DEFAULT 0;
    ALTER TABLE tastings ADD COLUMN place TEXT NOT NULL DEFAULT '';
    ALTER TABLE tastings ADD COLUMN out_photo TEXT;
    """,
    # value: marknadsvärde per flaska, valued: dagen det skrevs in
    """
    ALTER TABLE wines ADD COLUMN purchased TEXT;
    ALTER TABLE wines ADD COLUMN value REAL;
    ALTER TABLE wines ADD COLUMN value_currency TEXT NOT NULL DEFAULT '';
    ALTER TABLE wines ADD COLUMN valued TEXT;
    """,
    """
    ALTER TABLE queue ADD COLUMN count INT NOT NULL DEFAULT 1;
    """,
]


def connect(path) -> sqlite3.Connection:
    con = sqlite3.connect(path, timeout=30, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


def init(path, migrations=MIGRATIONS):
    con = connect(path)
    try:
        version = con.execute("PRAGMA user_version").fetchone()[0]
        if version > len(migrations):
            raise RuntimeError("Databasen kommer från en nyare version av appen")
        for number, sql in enumerate(migrations[version:], version + 1):
            # Allt eller inget: avbryts ett steg rullas hela steget tillbaka
            con.executescript(f"BEGIN; {sql}; PRAGMA user_version={number}; COMMIT;")
    finally:
        con.close()
