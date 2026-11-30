import { Autocomplete, TextField } from "@mui/material";
import React, { useCallback, useEffect, useState } from "react";
import SearchIcon from '@mui/icons-material/Search';
import { fetchCities } from "../../services/serverCalls";
import { InlineSpinner } from "../common/Spinner.jsx";

function SearchCities({handleLocation}) {

    const [options, setOptions] = useState([]);
    const [isMounted, setIsMounted] = useState(false);
    const [city, setCity] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const getCities = useCallback(async() => {
        setIsLoading(true);
        const cities = await fetchCities(city);
        setOptions(cities);
        setIsLoading(false);
    }, [city]);

    const handleCityChange = (event, value) => {
      const location = value.replaceAll(' ','').split(',');
      handleLocation({city:location[0],state:location[1], country:location[2]});
    };

    useEffect(() => {
        if (isMounted) {
          getCities()
        } else {
          setIsMounted(true);
        }
      }, [isMounted, city, getCities]);

  return (
    <Autocomplete
      sx={{
        flex: "1 1 260px",
        maxWidth: 400,
        minWidth: 0,
        "& .MuiAutocomplete-endAdornment": { top: "50%", transform: "translateY(-50%)", right: 8 },
        "& .MuiAutocomplete-clearIndicator, & .MuiAutocomplete-popupIndicator": { width: 44, height: 44 },
      }}
      options={options}
      loading={isLoading}
      getOptionLabel={(option) => option}
      onChange={handleCityChange}
      renderInput={(params) => (
        <TextField
        onChange={(event)=>setCity(event.target.value)}
          variant="standard"
          style={{
            width: "100%",
            boxSizing: "border-box",
            border: "1px solid var(--color-divider)",
            borderRadius: "20px",
            textAlign: "left",
            padding: "10px",
          }}
          {...params}
          placeholder="Search..."
          InputProps={{
            disableUnderline: true,
            ...params.InputProps,
            sx: { minHeight: 44 },
            startAdornment: (
              <>
                <SearchIcon />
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
        />
      )}
    />
  );
}

export default SearchCities;
