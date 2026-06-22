import { createBrowserRouter } from "react-router-dom";
import HomePage from "../features/Home/HomePage";
import HomeLayout from "../Layout/HomeLayout";


const router = createBrowserRouter(
    [
        {
            path: "/",
            element: <HomeLayout />,
            children: [
                {
                    index: true,
                    element: <HomePage />
                }
            ]
        }
    ]
)

export default router;