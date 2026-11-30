import { Button, Typography } from "@mui/material";
import { Box, Container } from "@mui/system";
import React, { useState } from "react";
import "./locationInfo.css";
import { getCoords, getTempDataAPI } from "../../services/serverCalls";
import LineChartTemp from "../lineChart/LineChartTemp";
import Carousel from "react-material-ui-carousel";
import SearchCities from "../search/SearchCities";
import { InlineSpinner } from "../common/Spinner.jsx";

function LocationInfo(props) {
  const [chartData, setChartData] = useState([]);
  const [location, setLocation] = useState({});
  const [isLoadingClimate, setIsLoadingClimate] = useState(false);

  const getTempData = async (lat, log) => {
    const result = await getTempDataAPI(lat, log);
    const time = result.data.hourly.time.map((item, index) => {
      const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
      const date = new Date(item);
      return `${days[date.getDay()]} ${date.getHours()}:${date.getMinutes()}0`;
    });
    const data = {
      time: time,
      temprature: result.data.hourly.temperature_2m,
      precipitation:result.data.hourly.precipitation,
      vpd:result.data.hourly.vapor_pressure_deficit,
      location:location,
    };
    setChartData((prev) => [...prev, data]);
  };

  const getLocationCoords = async() =>{
    setIsLoadingClimate(true);
    const {lat, lon} = await getCoords(location);
    await getTempData(lat, lon);
    setIsLoadingClimate(false);
  };

  const deleteChart = (key) => {
    const newChartData = chartData.filter((item, index) => {
      return index !== key;
    });
    setChartData(newChartData);
  };

  return (
    <Container disableGutters>
      <Typography variant="h5" component="p">Search a location to explore its climate</Typography>
      <br />
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "5px" }}>
        <SearchCities handleLocation={(city) => setLocation(city)} />
        <Button
          onClick={() =>
            getLocationCoords()
          }
          variant="contained"
          style={{ height: "55px", borderRadius: "20px"}}
          disabled={!!!location?.city || isLoadingClimate}
        >
          {isLoadingClimate ? <InlineSpinner size={20} /> : "Get Location Info"}
        </Button>
      </div>
      {chartData.length > 0 && (
        <div style={{ height: "1000px" }}>
          <Carousel animation="slide">
            {chartData.map((item, index) => (
              <Box key={index}>
                <br/>
                <Typography variant="h5" component="h2" margin="20px">{item.location.city}</Typography>
                <LineChartTemp chartData={item}/>
                <br />
                <Button
                  style={{ marginLeft: "50px", borderRadius: "20px" }}
                  onClick={() => deleteChart(index)}
                  variant="contained"
                  color="warning"
                >
                  Delete Chart
                </Button>
              </Box>
            ))}
          </Carousel>
        </div>
      )}
      <br />
    </Container>
  );
}

export default LocationInfo;
