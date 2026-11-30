import { Autocomplete, TextField } from "@mui/material";
import React, { useEffect, useState } from "react";
import SearchIcon from "@mui/icons-material/Search";
import { fetchCities } from "../../services/serverCalls";
import { InlineSpinner } from "../common/Spinner.jsx";

// Nominatim allows at most one request a second, so wait for a pause in typing.
export const SEARCH_DELAY_MS = 500;
const MIN_QUERY_LENGTH = 2;

// "Paris, Ile-de-France, France" -> { city, state, country }
const toLocation = (value) => {
  const [city, state, country] = value.replaceAll(" ", "").split(",");
  return { city, state, country };
};

function SearchCities({ handleLocation, label = "Search for a place" }) {
  const [options, setOptions] = useState([]);
  const [query, setQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const text = query.trim();
    if (text.length < MIN_QUERY_LENGTH) {
      setOptions([]);
      setIsLoading(false);
      return undefined;
    }
    // A reply that arrives after the user typed on is dropped.
    let current = true;
    const timer = setTimeout(async () => {
      setIsLoading(true);
      try {
        const cities = await fetchCities(text);
        if (current) setOptions(cities ?? []);
      } finally {
        if (current) setIsLoading(false);
      }
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <Autocomplete
      sx={{
        flex: "1 1 260px",
        maxWidth: 400,
        minWidth: 0,
        "& .MuiAutocomplete-clearIndicator, & .MuiAutocomplete-popupIndicator": { width: 44, height: 44 },
      }}
      options={options}
      loading={isLoading}
      // The server already filtered the options; don't filter them again.
      filterOptions={(x) => x}
      noOptionsText={query.trim().length < MIN_QUERY_LENGTH ? "Type a place name" : "No places found"}
      onInputChange={(event, value) => setQuery(value)}
      onChange={(event, value) => {
        if (value) handleLocation(toLocation(value));
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder="Search..."
          inputProps={{ ...params.inputProps, "aria-label": label }}
          InputProps={{
            ...params.InputProps,
            startAdornment: (
              <>
                <SearchIcon aria-hidden sx={{ color: "text.secondary", ml: 0.5 }} />
                {params.InputProps.startAdornment}
              </>
            ),
            endAdornment: (
              <>
                {isLoading && <InlineSpinner size={16} />}
                {params.InputProps.endAdornment}
              </>
            ),
          }}
          sx={{
            // A pill whose text input fills the whole 44px height.
            "& .MuiOutlinedInput-root": { borderRadius: 999, py: 0, pl: 1, minHeight: 44 },
            "& .MuiOutlinedInput-root .MuiAutocomplete-input": { py: 0, minHeight: 44, boxSizing: "border-box" },
          }}
        />
      )}
    />
  );
}

export default SearchCities;
